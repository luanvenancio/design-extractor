import type { PipelineError, Result } from "../domain/types";
import { ok } from "../domain/types";

export class AsyncPipeline<T> {
  private constructor(private promise: Promise<Result<T, PipelineError>>) {}

  static start<T>(value: T): AsyncPipeline<T> {
    return new AsyncPipeline(Promise.resolve(ok(value)));
  }

  chain<U>(
    fn: (input: T) => Promise<Result<U, PipelineError>>
  ): AsyncPipeline<U> {
    const newPromise = this.promise.then((result) => {
      if (!result.ok) return result;
      return fn(result.value);
    });
    return new AsyncPipeline(newPromise);
  }

  tap(fn: (input: T) => Promise<void | Result<any, any>>): AsyncPipeline<T> {
    const newPromise = this.promise.then(async (result) => {
      if (!result.ok) return result;
      try {
        await fn(result.value);
      } catch (e) {
        console.warn("[Pipeline Warning] Step failed but flow continued:", e);
      }
      return result;
    });
    return new AsyncPipeline(newPromise);
  }

  async execute(): Promise<Result<T, PipelineError>> {
    return this.promise;
  }
}
