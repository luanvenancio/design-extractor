import type { PipelineError, Result } from "../domain/types";
import { ok } from "../domain/types";

export class AsyncPipeline<T> {
  private constructor(
    private readonly promise: Promise<Result<T, PipelineError>>
  ) {}

  static start<T>(value: T): AsyncPipeline<T> {
    return new AsyncPipeline(Promise.resolve(ok(value)));
  }

  chain<U>(
    fn: (input: T) => Promise<Result<U, PipelineError>>
  ): AsyncPipeline<U> {
    const newPromise: Promise<Result<U, PipelineError>> = this.promise.then(
      async (result) => {
        if (!result.ok) {
          return result as Result<U, PipelineError>;
        }

        try {
          return await fn(result.value);
        } catch (e) {
          return {
            ok: false,
            error: e as PipelineError,
          };
        }
      }
    );

    return new AsyncPipeline(newPromise);
  }

  tap(fn: (input: T) => Promise<void>): AsyncPipeline<T> {
    const newPromise: Promise<Result<T, PipelineError>> = this.promise.then(
      async (result) => {
        if (!result.ok) return result;

        try {
          await fn(result.value);
        } catch (e) {
          console.warn("[Pipeline Warning] Step failed but flow continued:", e);
        }

        return result;
      }
    );

    return new AsyncPipeline(newPromise);
  }

  execute(): Promise<Result<T, PipelineError>> {
    return this.promise;
  }
}
