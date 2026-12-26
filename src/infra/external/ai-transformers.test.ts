import { describe, expect, it } from "bun:test";
import { TransformersAIAdapter } from "./ai-transformers.adapter";

type Load = NonNullable<Parameters<typeof TransformersAIAdapter.init>[1]>;

const fake = (broken: string[], seen: unknown[] = []) =>
  (async (task: string, _model: string, options: unknown) => {
    seen.push(options);
    if (broken.includes(task)) throw new Error("corrupt download");
    return async () => ({ data: [0.6, 0.8] });
  }) as unknown as Load;

describe("model loading", () => {
  it("fails when nothing loads", async () => {
    await expect(TransformersAIAdapter.init("models", fake(["feature-extraction"]))).rejects.toMatchObject({
      _tag: "ModelLoadFailed",
    });
  });

  it("loads the compressed weights from this machine only", async () => {
    const seen: unknown[] = [];
    await TransformersAIAdapter.init("models", fake([], seen));
    expect(seen).toEqual([{ dtype: "int8", local_files_only: true }]);
  });
});
