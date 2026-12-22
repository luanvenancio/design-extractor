import { Context, Effect, Fiber, Semaphore } from "effect";
import type { ILogger, IModels } from "@core/domain/ports";
import { InferenceFailed, ModelLoadFailed, ModelUnavailable } from "@core/errors/domain";
import { TransformersAIAdapter } from "./ai-transformers.adapter";

export type ModelBackend = Pick<TransformersAIAdapter, "generateEmbedding" | "embedTextForImages" | "embedImage" | "classifyImage">;

export class Models extends Context.Service<Models, IModels>()("design-extractor/Models") {}

/**
 * The models on this machine, loaded on first use and tried again after a failed load.
 * Inference runs one at a time, whoever asks: the permit lives here so no caller can go around it.
 */
export const makeModels = (options: { readonly logger: ILogger; readonly load?: () => Promise<ModelBackend> }): Effect.Effect<IModels> =>
  Effect.sync(() => {
    const load = options.load ?? (() => TransformersAIAdapter.init());
    const permit = Semaphore.makeUnsafe(1);
    let loading: Promise<ModelBackend> | null = null;

    const backend = Effect.tryPromise({
      try: () =>
        (loading ??= load().catch((error) => {
          loading = null;
          options.logger.warn("Language models could not be loaded; search uses words only", { error });
          throw error;
        })),
      catch: (cause) => (cause instanceof ModelLoadFailed ? cause : new ModelLoadFailed({ cause })),
    });

    const infer = <A>(task: string, input: string, run: (models: ModelBackend) => Promise<A>) =>
      Effect.flatMap(backend, (models) => {
        const work = Effect.tryPromise({
          try: () => run(models),
          catch: (cause) =>
            cause instanceof ModelUnavailable || cause instanceof InferenceFailed
              ? cause
              : new InferenceFailed({ task, input: input.slice(0, 100), cause }),
        });
        // Waiting for the permit can be interrupted; a running inference cannot be stopped, so it keeps
        // the permit until it really ends, while a caller that gives up is free to go.
        return Effect.uninterruptibleMask((restore) =>
          restore(permit.take(1)).pipe(
            Effect.andThen(Effect.forkDetach(Effect.ensuring(work, permit.release(1)))),
            Effect.flatMap((running) => restore(Fiber.join(running))),
          ),
        );
      });

    return {
      ready: backend.pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ),
      embedText: (text) => infer("embedding", text, (m) => m.generateEmbedding(text)),
      embedForImages: (text) => infer("embedding", text, (m) => m.embedTextForImages(text)),
      embedImage: (path) => infer("image-embedding", path, (m) => m.embedImage(path)),
      classifyImage: (path, threshold) => infer("classification", path, (m) => m.classifyImage(path, threshold)),
    };
  });
