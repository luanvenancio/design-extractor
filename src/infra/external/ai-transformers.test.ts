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
    if (loaded._tag === "Err") throw new Error("nothing loaded");
    expect(await loaded.value.generateEmbedding("a page")).toEqual({ _tag: "Ok", value: [0.6, 0.8] });
    const tags = await loaded.value.classifyImage("x.jpg");
    expect(tags._tag === "Err" && tags.error.type).toBe("ServiceDegraded");
  });

  it("fails when nothing loads", async () => {
    const loaded = await TransformersAIAdapter.init(fake(["feature-extraction", "zero-shot-image-classification"]));
    expect(loaded._tag === "Err" && loaded.error.type).toBe("ModelLoadFailed");
  });

  it("loads with dtype fp32", async () => {
    const seen: unknown[] = [];
    await TransformersAIAdapter.init(fake([], seen));
    expect(seen).toEqual([{ dtype: "fp32" }, { dtype: "fp32" }]);
  });
});
