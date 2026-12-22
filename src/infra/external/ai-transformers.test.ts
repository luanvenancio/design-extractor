import { describe, expect, it } from "bun:test";
import { TransformersAIAdapter } from "./ai-transformers.adapter";

type Load = NonNullable<Parameters<typeof TransformersAIAdapter.init>[0]>;

const fake = (broken: string[], seen: unknown[] = []) =>
  (async (task: string, _model: string, options: unknown) => {
    seen.push(options);
    if (broken.includes(task)) throw new Error("corrupt download");
    return task === "feature-extraction" ? async () => ({ data: [0.6, 0.8] }) : async () => [{ label: "playful", score: 0.9 }];
  }) as unknown as Load;

describe("model loading", () => {
  it("a broken classifier leaves text embeddings working", async () => {
    const loaded = await TransformersAIAdapter.init(fake(["zero-shot-image-classification"]));
    expect(await loaded.generateEmbedding("a page")).toEqual([0.6, 0.8]);
    await expect(loaded.classifyImage("x.jpg")).rejects.toMatchObject({ _tag: "ModelUnavailable" });
  });

  it("fails when nothing loads", async () => {
    await expect(TransformersAIAdapter.init(fake(["feature-extraction", "zero-shot-image-classification"]))).rejects.toMatchObject({
      _tag: "ModelLoadFailed",
    });
  });

  it("loads with dtype fp32", async () => {
    const seen: unknown[] = [];
    await TransformersAIAdapter.init(fake([], seen));
    expect(seen).toEqual([{ dtype: "fp32" }, { dtype: "fp32" }]);
  });
});
