import { Context, Effect, Fiber, Semaphore } from "effect";
import type { IModels } from "@core/domain/ports";
import { InferenceFailed, ModelLoadFailed, ModelUnavailable } from "@core/errors/domain";
import type { ModelsStatus } from "@core/domain/models-status";
import { TransformersAIAdapter } from "./ai-transformers.adapter";
import type { ModelFiles } from "./model-files";

export type ModelBackend = Pick<TransformersAIAdapter, "generateEmbedding" | "embedTextForImages" | "embedImage">;

export class Models extends Context.Service<Models, IModels>()("design-extractor/Models") {}

/**
 * The models on this machine, loaded on first use and tried again after a failed load.
 * With `files`, they may not be here yet: until they are, every call fails at once instead of
 * waiting, so a search is answered with words while they download.
 * Inference runs one at a time, whoever asks: the permit lives here so no caller can go around it.
 */
export const makeModels = (
  options: { readonly load: () => Promise<ModelBackend>; readonly files?: ModelFiles; readonly onStatus?: (status: ModelsStatus) => void },
): Effect.Effect<IModels> =>
  Effect.sync(() => {
    const { load, files } = options;
    let status: ModelsStatus = !files || files.present() ? { at: "ready" } : { at: "stopped", ...files.progress() };
    const tell = (next: ModelsStatus) => {
      status = next;
      options.onStatus?.(next);
    };
    let getting: Promise<void> | null = null;
    const permit = Semaphore.makeUnsafe(1);
    let loading: Promise<ModelBackend> | null = null;

    const loaded = Effect.tryPromise({
      try: () =>
        (loading ??= load().catch((error) => {
          loading = null;
          throw error;
        })),
      catch: (cause) => (cause instanceof ModelLoadFailed ? cause : new ModelLoadFailed({ cause })),
    }).pipe(Effect.tapCause((cause) => Effect.logWarning("Language models could not be loaded; search uses words only", cause)));
    const backend = Effect.suspend((): Effect.Effect<ModelBackend, ModelLoadFailed | ModelUnavailable> => (status.at === "ready" ? loaded : Effect.fail(new ModelUnavailable({ model: "not downloaded yet" }))));

    const download = async (from: ModelFiles) => {
      let told = 0;
      tell({ at: "getting", ...from.progress() });
      await from.get((done, total) => {
        // several chunks arrive a millisecond; the app needs a few steps a second
        if (Date.now() - told < 250) return;
        told = Date.now();
        tell({ at: "getting", done, total });
      });
      tell({ at: "ready" });
    };
    const prepare = Effect.suspend(() =>
      !files || status.at === "ready"
        ? Effect.void
        : Effect.tryPromise({ try: () => (getting ??= download(files).finally(() => (getting = null))), catch: (cause) => cause }).pipe(
            Effect.catch((cause) => {
              if (status.at === "getting") tell({ at: "stopped", ...files.progress() });
              return Effect.logWarning("The search models could not be downloaded; search uses words only", cause);
            }),
          ),
    );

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
      prepare,
      status: () => status,
      ready: backend.pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ),
      embedText: (text) => infer("embedding", text, (m) => m.generateEmbedding(text)),
      embedForImages: (text) => infer("embedding", text, (m) => m.embedTextForImages(text)),
      embedImage: (path) => infer("image-embedding", path, (m) => m.embedImage(path)),
    };
  });
