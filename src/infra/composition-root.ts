import { mkdirSync } from "fs";
import path from "path";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Context, Effect, Layer, ManagedRuntime } from "effect";
import type { Env } from "@config/env";
import type { IHarvester, ILogger } from "@core/domain/ports";
import type { AiError } from "@core/errors/domain";
import type { CaptureProgress } from "@core/domain/progress";
import { makeCaptureSite } from "@app/usecases/capture-site.usecase";
import { MIN_VISUAL_SCORE, makeSearchLibrary } from "@app/usecases/search-library.usecase";
import { makeSubprocessHarvester } from "@infra/external/subprocess-harvester";
import { makeModels } from "@infra/external/models";
import { PinoLoggerAdapter } from "@infra/logging/pino-logger.adapter";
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
    readonly logger?: ILogger;
  },
): Library => {
  const logger = options.logger ?? new PinoLoggerAdapter();
  const dataDir = path.resolve(env.DATA_DIR);
  const workDir = path.join(dataDir, "tmp");
  const derivedDir = path.join(dataDir, "derived");
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(derivedDir, { recursive: true });

  const db = openDatabase(path.join(dataDir, "library.db"));
  const blobs = createFileBlobStore(path.join(dataDir, "blobs"));
  const failures = createFailureRepository(db);
  const captures = createCaptureRepository(db, blobs);

  const models = Effect.runSync(makeModels({ logger }));
  /** A vector for the callers that can do without: null when the model cannot give one. */
  const orNothing = (vector: Effect.Effect<number[], AiError>) => Effect.orElseSucceed(vector, () => null);
  const modelProducers = Effect.map(models.ready, (ready) =>
    ready ? [textEmbeddingProducer(blobs, models), visualTagsProducer(blobs, models), visualEmbeddingProducer(blobs, models)] : [],
  );

  const captureSiteDeps = {
    db,
    captures,
    failures,
    quickProducers: [designDescriptionProducer(blobs), colorPaletteProducer(blobs)],
    embedVisual: (screenshotPath: string) => orNothing(models.embedImage(screenshotPath)),
    warmCards: (asset: string) => warmCardPictures(blobs, derivedDir, asset),
    logger,
  };

  // the browser runs in a Node child process, started on the first capture
  const harvesterLayer = Layer.effect(Harvester, makeSubprocessHarvester({ workDir, logger })).pipe(Layer.provide(BunServices.layer));

  // the queue starts the jobs an earlier run left, and stops with the runtime
  const runtime = ManagedRuntime.make(
    Layer.effect(
      CaptureQueueService,
      Effect.gen(function* () {
        const worker = yield* makeModelWorker({ db, producers: modelProducers, logger });
        const captureSite = makeCaptureSite({ ...captureSiteDeps, harvester: yield* Harvester, wakeModels: worker.wake });
        return yield* makeCaptureQueue({
          db,
          defaultPages: env.CAPTURE_CONCURRENCY,
          run: captureSite,
          onEvent: options.onJobEvent,
          ...(options.onProgress ? { onProgress: options.onProgress } : {}),
          // a job given up on is reported, not dropped
          onInterrupted: (job) =>
            void failures.save({
              url: job.url,
              urlRaw: job.url,
              attemptedAt: job.createdAt,
              durationMs: 0,
              errorType: "Interrupted",
              cause: "The server stopped before this capture finished",
              attempts: job.attempts,
            }),
          logger,
        });
      }),
    ).pipe(Layer.provide(harvesterLayer)),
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
    embedVisual: (text) => Effect.runPromise(orNothing(models.embedForImages(text))),
    embed: (text) => Effect.runPromise(orNothing(models.embedText(text))),
  });

  return {
    db,
    blobs,
    failures,
    queue,
    search,
    derivedDir,
    shutdown: async () => {
      // the queue stops first, then the runner it was using
      await runtime.dispose();
      db.close();
    },
  };
};
