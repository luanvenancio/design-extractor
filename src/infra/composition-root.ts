import { mkdirSync } from "fs";
import path from "path";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Cause, Context, Effect, Layer, ManagedRuntime, Semaphore } from "effect";
import type { Env } from "@config/env";
import type { IAIService, IHarvester } from "@core/domain/ports";
import type { CaptureProgress } from "@core/domain/progress";
import { makeCaptureSite } from "@app/usecases/capture-site.usecase";
import { MIN_VISUAL_SCORE, makeSearchLibrary } from "@app/usecases/search-library.usecase";
import { makeSubprocessHarvester } from "@infra/external/subprocess-harvester";
import { TransformersAIAdapter } from "@infra/external/ai-transformers.adapter";
import { observability as defaultObservability } from "@infra/observability/observability";
import { makeModelWorker } from "@infra/queue/model-worker";
import { CaptureQueueService, makeCaptureQueue, type CaptureQueue, type JobEvent } from "@infra/queue/in-process-queue";
import {
  colorPaletteProducer,
  designDescriptionProducer,
  textEmbeddingProducer,
  visualEmbeddingProducer,
  visualTagsProducer,
} from "@infra/search/producers";
import { warmCardPictures } from "@infra/image/card-cache";
import { createFileBlobStore } from "@infra/sqlite/blob-store";
import { createCaptureRepository } from "@infra/sqlite/capture-repository";
import { openDatabase } from "@infra/sqlite/db";
import { createFailureRepository } from "@infra/sqlite/failure-repository";

/** Cosine similarity a capture needs, when it matches by meaning alone, to count as a search result. */
const DEFAULT_MIN_VECTOR_SCORE = 0.3;

class Harvester extends Context.Service<Harvester, IHarvester>()("design-extractor/Harvester") {}

export interface Library {
  readonly db: ReturnType<typeof openDatabase>;
  readonly blobs: ReturnType<typeof createFileBlobStore>;
  readonly failures: ReturnType<typeof createFailureRepository>;
  readonly queue: CaptureQueue;
  readonly search: ReturnType<typeof makeSearchLibrary>;
  readonly derivedDir: string;
  /** Where logs, spans and metrics go; provide it to whatever runs outside the queue's runtime. */
  readonly observability: Layer.Layer<never>;
  readonly shutdown: () => Promise<void>;
}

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
    readonly observability?: Layer.Layer<never>;
  },
): Library => {
  const observability = options.observability ?? defaultObservability({ level: env.LOG_LEVEL });
  const report = (effect: Effect.Effect<void>) => void Effect.runFork(Effect.provide(effect, observability));
  /** The value, or null with the reason logged: search and capture go on without a model. */
  const orNull = <A>(what: string, result: { _tag: "Ok"; value: A } | { _tag: "Err"; error: unknown }): A | null => {
    if (result._tag === "Ok") return result.value;
    report(Effect.logWarning(what, Cause.die(result.error)));
    return null;
  };
  const dataDir = path.resolve(env.DATA_DIR);
  const workDir = path.join(dataDir, "tmp");
  const derivedDir = path.join(dataDir, "derived");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(derivedDir, { recursive: true });

  const db = openDatabase(path.join(dataDir, "library.db"));
  const blobs = createFileBlobStore(path.join(dataDir, "blobs"));
  const failures = createFailureRepository(db);
  const captures = createCaptureRepository(db, blobs);

  let models: Promise<IAIService | null> | null = null;
  const getModels = (): Promise<IAIService | null> => {
    models ??= TransformersAIAdapter.init().then((result) => {
      if (result._tag === "Ok") return result.value;
      report(Effect.logWarning("Language models could not be loaded; search uses words only", Cause.die(result.error)));
      models = null; // try again on the next use
      return null;
    });
    return models;
  };

  const modelPermit = Semaphore.makeUnsafe(1);
  const modelProducers = async () => {
    const ai = await getModels();
    return ai ? [textEmbeddingProducer(blobs, ai), visualTagsProducer(blobs, ai), visualEmbeddingProducer(blobs, ai)] : [];
  };

  const captureSiteDeps = {
    db,
    captures,
    failures,
    quickProducers: [designDescriptionProducer(blobs), colorPaletteProducer(blobs)],
    embedVisual: async (screenshotPath: string) => {
      const ai = await getModels();
      if (!ai) return null;
      const result = await Effect.runPromise(modelPermit.withPermits(1)(Effect.promise(() => ai.embedImage(screenshotPath))));
      return orNull("A screenshot could not be embedded", result);
    },
    warmCards: (asset: string) => warmCardPictures(blobs, derivedDir, asset),
  };

  // the browser runs in a Node child process, started on the first capture
  const harvesterLayer = Layer.effect(Harvester, makeSubprocessHarvester({ workDir })).pipe(Layer.provide(BunServices.layer));

  // the queue starts the jobs an earlier run left, and stops with the runtime
  const runtime = ManagedRuntime.make(
    Layer.effect(
      CaptureQueueService,
      Effect.gen(function* () {
        const models = yield* makeModelWorker({ db, producers: modelProducers, permit: modelPermit });
        const captureSite = makeCaptureSite({ ...captureSiteDeps, harvester: yield* Harvester, wakeModels: models.wake });
        return yield* makeCaptureQueue({
          db,
          defaultPages: env.CAPTURE_CONCURRENCY,
          run: captureSite,
          onEvent: options.onJobEvent,
          ...(options.onProgress ? { onProgress: options.onProgress } : {}),
          // a job given up on is reported, not dropped
          onInterrupted: (job) => {
            report(Effect.logWarning("Giving up on a capture the server stopped twice").pipe(Effect.annotateLogs({ jobId: job.id, url: job.url })));
            failures.save({
              url: job.url,
              urlRaw: job.url,
              attemptedAt: job.createdAt,
              durationMs: 0,
              errorType: "Interrupted",
              cause: "The server stopped before this capture finished",
              attempts: job.attempts,
            });
          },
        });
      }),
    ).pipe(Layer.provide(harvesterLayer), Layer.provide(observability)),
  );
  const queue = runtime.runSync(
    Effect.gen(function* () {
      return yield* CaptureQueueService;
    }),
  );

  const search = makeSearchLibrary({
    db,
    failures,
    minVectorScore: DEFAULT_MIN_VECTOR_SCORE,
    minVisualScore: MIN_VISUAL_SCORE,
    embedVisual: async (text) => {
      const ai = await getModels();
      if (!ai) return null;
      return orNull("A search could not be compared with pictures", await ai.embedTextForImages(text));
    },
    embed: async (text) => {
      const ai = await getModels();
      if (!ai) return null;
      return orNull("A search text could not be embedded", await ai.generateEmbedding(text));
    },
  });

  return {
    db,
    blobs,
    failures,
    queue,
    search,
    derivedDir,
    observability,
    shutdown: async () => {
      // the queue stops first, then the runner it was using
      await runtime.dispose();
      db.close();
    },
  };
};
