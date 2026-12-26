import { mkdirSync } from "fs";
import path from "path";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Cause, Context, Effect, Layer, ManagedRuntime } from "effect";
import { modelsDirOf, type Env } from "@config/env";
import type { ModelsStatus } from "@core/domain/models-status";
import type { IHarvester } from "@core/domain/ports";
import type { PageLink } from "@core/domain/types";
import type { AiError } from "@core/errors/domain";
import type { HarvestError } from "@core/errors/harvest";
import type { CaptureProgress } from "@core/domain/progress";
import { makeCaptureSite } from "@app/usecases/capture-site.usecase";
import { MIN_VISUAL_SCORE, Search, makeSearch } from "@app/usecases/search-library.usecase";
import { makeSubprocessHarvester } from "@infra/external/subprocess-harvester";
import { Models, makeModels, type ModelBackend } from "@infra/external/models";
import { observability as defaultObservability } from "@infra/observability/observability";
import { TransformersAIAdapter } from "@infra/external/ai-transformers.adapter";
import { makeModelFiles, type ModelFiles } from "@infra/external/model-files";
import { makeModelWorker } from "@infra/queue/model-worker";
import { CaptureQueueService, makeCaptureQueue, type CaptureQueue, type JobEvent } from "@infra/queue/in-process-queue";
import {
  colorPaletteProducer,
  designDescriptionProducer,
  lookProducer, pageTextProducer,
  textEmbeddingProducer,
  visualEmbeddingProducer,
} from "@infra/search/producers";
import { sectionsProducer } from "@infra/search/sections";
import { makeLaterPictures, warmCardPictures } from "@infra/image/card-cache";
import type { QueryVectors } from "@core/logic/sections";
import { createFileBlobStore } from "@infra/sqlite/blob-store";
import { createCaptureRepository } from "@infra/sqlite/capture-repository";
import { openDatabase } from "@infra/sqlite/db";
import { createFailureRepository } from "@infra/sqlite/failure-repository";
import { lockLibrary } from "@infra/sqlite/library-lock";

/** Cosine similarity a capture needs, when it matches by meaning alone, to count as a search result. */
const DEFAULT_MIN_VECTOR_SCORE = 0.3;

class Harvester extends Context.Service<Harvester, IHarvester>()("design-extractor/Harvester") {}
/** The library's database, open for as long as anything that uses it. */
class Database extends Context.Service<Database, ReturnType<typeof openDatabase>>()("design-extractor/Database") {}

export interface Library {
  readonly db: ReturnType<typeof openDatabase>;
  readonly blobs: ReturnType<typeof createFileBlobStore>;
  readonly failures: ReturnType<typeof createFailureRepository>;
  readonly queue: CaptureQueue;
  readonly search: ReturnType<typeof makeSearch>;
  readonly dir: string;
  readonly derivedDir: string;
  /** A search as vectors, for the sections; either is null without its model. */
  readonly queryVectors: (q: string) => Effect.Effect<QueryVectors>;
  /**
   * Gets the search models if they are not here, carrying on from where a download stopped, and loads them
   * ahead of the first search when there is anything to search. Nothing else waits for it.
   */
  readonly prepareModels: Effect.Effect<void>;
  readonly modelsStatus: () => ModelsStatus;
  /** Makes the card pictures a copied or older library lacks, newest first, so none is waited for. */
  readonly preparePictures: Effect.Effect<void>;
  /** The menu links of a page, from a visit of its own outside the queue. Interrupting it cancels the visit. */
  readonly findLinks: (url: string) => Effect.Effect<PageLink[], HarvestError>;
  /** Where logs, spans and metrics go; provide it to whatever runs outside the runtime. */
  readonly observability: Layer.Layer<never>;
  readonly shutdown: () => Promise<void>;
}

/** A vector for the callers that can do without: null when the model cannot give one. */
const orNothing = (vector: Effect.Effect<number[], AiError>) =>
  vector.pipe(
    Effect.tapCause((cause) => {
      // models that are still on their way are no news: the app shows how far they are
      const expected = Cause.hasInterruptsOnly(cause) || cause.reasons.some((r) => Cause.isFailReason(r) && r.error._tag === "ModelUnavailable");
      return expected ? Effect.void : Effect.logWarning("The model gave no vector", cause);
    }),
    Effect.orElseSucceed(() => null),
  );

/**
 * Everything the server needs, wired once. The library is one folder
 * (database, blobs, derived pictures, working files). The browser and the
 * language models are started when first needed, so the server itself is up
 * at once and a missing model never blocks listing or capturing.
 */
export const createLibrary = (
  env: Env,
  options: {
    readonly onJobEvent: (event: JobEvent) => void;
    readonly onProgress?: (jobId: string, progress: CaptureProgress) => void;
    readonly onModels?: (status: ModelsStatus) => void;
    readonly observability?: Layer.Layer<never>;
    /** For tests; by default the models on this machine, and the files they need. */
    readonly loadModels?: () => Promise<ModelBackend>;
    readonly modelFiles?: ModelFiles;
  },
): Library => {
  const observability = options.observability ?? defaultObservability({ level: env.LOG_LEVEL });
  const dataDir = path.resolve(env.DATA_DIR);
  const workDir = path.join(dataDir, "tmp");
  const derivedDir = path.join(dataDir, "derived");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(derivedDir, { recursive: true });
  // before anything reads the queue: a second server must not touch the first one's jobs
  const unlock = lockLibrary(dataDir);
  const blobs = createFileBlobStore(path.join(dataDir, "blobs"));

  const laterPictures = (asset: string) =>
    makeLaterPictures(blobs, derivedDir, asset).pipe(Effect.catchCause((cause) => Effect.logWarning("Card pictures could not be made", cause)));

  const databaseLayer = Layer.effect(
    Database,
    Effect.acquireRelease(
      Effect.sync(() => openDatabase(path.join(dataDir, "library.db"))),
      (db) => Effect.sync(() => db.close()),
    ),
  );
  const modelsDir = modelsDirOf(env);
  let backlog: { readonly done: number; readonly total: number } | null = null;
  let wakeWorker: Effect.Effect<void> = Effect.void;
  const modelFiles = options.modelFiles ?? (options.loadModels ? undefined : makeModelFiles(modelsDir));
  const modelsLayer = Layer.effect(
    Models,
    makeModels({
      load: options.loadModels ?? (() => TransformersAIAdapter.init(modelsDir)),
      ...(modelFiles ? { files: modelFiles } : {}),
      onStatus: () => options.onModels?.(modelsStatus()),
    }),
  );
  // the browser runs in a Node child process, started on the first capture
  const harvesterLayer = Layer.effect(Harvester, makeSubprocessHarvester({ workDir, ...(env.CAPTURE_RUNNER ? { command: [process.execPath, env.CAPTURE_RUNNER] as const } : {}) })).pipe(Layer.provide(BunServices.layer));

  const searchLayer = Layer.effect(
    Search,
    Effect.gen(function* () {
      const db = yield* Database;
      const models = yield* Models;
      return makeSearch({
        db,
        failures: createFailureRepository(db),
        minVectorScore: DEFAULT_MIN_VECTOR_SCORE,
        minVisualScore: MIN_VISUAL_SCORE,
        embedVisual: (text) => orNothing(models.embedForImages(text)),
        embed: (text) => orNothing(models.embedText(text)),
      });
    }),
  );

  // the queue starts the jobs an earlier run left, and stops with the runtime
  const queueLayer = Layer.effect(
    CaptureQueueService,
    Effect.gen(function* () {
      const db = yield* Database;
      const models = yield* Models;
      const failures = createFailureRepository(db);
      const quickProducers = [designDescriptionProducer(blobs), colorPaletteProducer(blobs), pageTextProducer(blobs), lookProducer(blobs)];
      // the quick ones too: a process killed right after a save leaves them unmade
      const workerProducers = Effect.map(models.ready, (ready) => [
        ...quickProducers,
        ...(ready ? [textEmbeddingProducer(blobs, models), visualEmbeddingProducer(blobs, models), sectionsProducer(blobs, models)] : []),
      ]);
      const worker = yield* makeModelWorker({
        db,
        producers: workerProducers,
        onBacklog: (now) => {
          const told = backlog !== now;
          backlog = now;
          if (told && models.status().at === "ready") options.onModels?.(modelsStatus());
        },
      });
      wakeWorker = worker.wake;
      const captureSite = makeCaptureSite({
        db,
        captures: createCaptureRepository(db, blobs),
        failures,
        quickProducers,
        embedVisual: (screenshotPath) => orNothing(models.embedImage(screenshotPath)),
        // what the canvas shows first is part of the save; the rest follows it
        warmCards: (asset) => warmCardPictures(blobs, derivedDir, asset).pipe(Effect.tap(() => Effect.forkDetach(laterPictures(asset)))),
        harvester: yield* Harvester,
        wakeModels: worker.wake,
      });
      return yield* makeCaptureQueue({
        db,
        defaultPages: env.CAPTURE_CONCURRENCY,
        run: captureSite,
        onEvent: options.onJobEvent,
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
        // a job given up on is reported, not dropped
        onInterrupted: (job) =>
          Effect.logWarning("Giving up on a capture the server stopped twice").pipe(
            Effect.annotateLogs({ jobId: job.id, url: job.url }),
            Effect.andThen(
              failures.save({
                url: job.url,
                urlRaw: job.url,
                attemptedAt: job.createdAt,
                durationMs: 0,
                errorType: "Interrupted",
                cause: "The server stopped before this capture finished",
                attempts: job.attempts,
              }),
            ),
            Effect.asVoid,
          ),
      });
    }),
  );

  // each layer is built after the ones it is provided with and released before them: queue, runner, database
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(queueLayer, searchLayer).pipe(
      Layer.provideMerge(modelsLayer),
      // merged, not only provided: the visits that read a page's menu use it outside the queue
      Layer.provideMerge(harvesterLayer),
      Layer.provideMerge(databaseLayer),
      Layer.provide(observability),
    ),
  );
  const { harvester, models, ...services } = runtime.runSync(
    Effect.gen(function* () {
      return { db: yield* Database, queue: yield* CaptureQueueService, search: yield* Search, harvester: yield* Harvester, models: yield* Models };
    }),
  );
  function modelsStatus(): ModelsStatus {
    const now = models.status();
    return now.at === "ready" && backlog ? { at: "reading", ...backlog } : now;
  }
  const warm = Effect.suspend(() =>
    models.status().at === "ready" && services.db.query("SELECT 1 FROM captures LIMIT 1").get()
      ? Effect.asVoid(Effect.all([orNothing(models.embedText("warm")), orNothing(models.embedForImages("warm"))]))
      : Effect.void,
  );
  // what was saved without the models is gone through as soon as they are here
  const prepareModels = models.prepare.pipe(
    Effect.andThen(Effect.suspend(() => wakeWorker)),
    Effect.andThen(warm),
    Effect.provide(observability),
  );

  return {
    ...services,
    blobs,
    failures: createFailureRepository(services.db),
    dir: dataDir,
    derivedDir,
    queryVectors: (q) =>
      Effect.all({ picture: orNothing(models.embedForImages(q)), words: orNothing(models.embedText(q)) }, { concurrency: 2 }).pipe(Effect.provide(observability)),
    prepareModels,
    modelsStatus,
    preparePictures: Effect.suspend(() =>
      Effect.forEach(services.db.query("SELECT DISTINCT screenshot_asset AS a FROM captures ORDER BY captured_at DESC").all() as { a: string }[], ({ a }) => laterPictures(a), { discard: true }),
    ).pipe(Effect.provide(observability)),
    findLinks: (url) => harvester.links(url),
    observability,
    shutdown: () => runtime.dispose().finally(unlock),
  };
};
