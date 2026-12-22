import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { Effect } from "effect";
import sharp from "sharp";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { gemmaLabelsProducer, gemmaLabelsProducerIfAvailable, listOllamaModels, parseLabels } from "./ollama-labels";

// a fake Ollama: /api/tags and /api/chat, recording what the producer sent
let server: ReturnType<typeof Bun.serve>;
let baseUrl = "";
let chatBodies: any[] = [];
let reply: { status: number; content: string } = { status: 200, content: "{}" };
let file = "";

beforeAll(async () => {
  server = Bun.serve({
    port: 0,
    fetch: async (req) => {
      const url = new URL(req.url);
      if (url.pathname === "/api/tags") return Response.json({ models: [{ name: "gemma3:4b" }, { name: "llama3:8b" }] });
      if (url.pathname === "/api/chat") {
        chatBodies.push(await req.json());
        return reply.status === 200
          ? Response.json({ message: { role: "assistant", content: reply.content } })
          : new Response("boom", { status: reply.status });
      }
      return new Response("nope", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
  file = path.join(mkdtempSync(path.join(tmpdir(), "gemma-")), "shot.png");
  writeFileSync(file, await sharp({ create: { width: 200, height: 600, channels: 3, background: "#123456" } }).png().toBuffer());
});
afterAll(() => server.stop(true));

const blobs = { pathFor: () => file } as never;
const capture = { id: "c1", url: "https://x.example", dom_asset: "json:x", screenshot_asset: "png:x" };

describe("ollama labels", () => {
  it("lists the pulled models, and is null when nothing answers", async () => {
    expect(await listOllamaModels(baseUrl)).toEqual(["gemma3:4b", "llama3:8b"]);
    expect(await listOllamaModels("http://localhost:1")).toBeNull();
  });

  it("builds no producer when Ollama is absent or the model is not pulled (and says nothing)", async () => {
    expect(await gemmaLabelsProducerIfAvailable(blobs, { baseUrl: "http://localhost:1" })).toBeNull();
    expect(await gemmaLabelsProducerIfAvailable(blobs, { baseUrl, model: "gemma3:12b" })).toBeNull();
    expect(await gemmaLabelsProducerIfAvailable(blobs, { baseUrl })).not.toBeNull();
  });

  it("asks with the picture and a closed schema, and keeps only words from the lists", async () => {
    chatBodies = [];
    reply = { status: 200, content: JSON.stringify({ pageType: "saas", tags: ["Minimalist", "dark theme", "vaporwave", "dark theme"] }) };
    const producer = (await gemmaLabelsProducerIfAvailable(blobs, { baseUrl }))!;
    expect(producer.kind).toBe("visual_tags");
    expect(producer.producer).toBe("ollama:gemma3:4b");

    const payload = await Effect.runPromise(producer.compute(capture));
    expect(payload).toEqual({ tags: ["minimalist", "dark theme"], pageType: "saas" });

    const sent = chatBodies[0];
    expect(sent.model).toBe("gemma3:4b");
    expect(sent.stream).toBe(false);
    expect(sent.format.properties.pageType.enum).toContain("docs");
    expect(sent.messages[0].images).toHaveLength(1);
    const picture = await sharp(Buffer.from(sent.messages[0].images[0], "base64")).metadata();
    expect([picture.width, picture.height]).toEqual([896, 896]);
  });

  it("drops a page type outside the list", () => {
    expect(parseLabels('{"pageType":"blog","tags":["retro"]}')).toEqual({ tags: ["retro"], pageType: null });
    expect(parseLabels('{"tags":"not a list"}')).toEqual({ tags: [], pageType: null });
  });

  it("fails the capture, storing nothing, when the server errors", async () => {
    reply = { status: 500, content: "" };
    const error = await Effect.runPromise(Effect.flip(gemmaLabelsProducer(blobs, { baseUrl }).compute(capture)));
    expect([error._tag, String((error as { cause?: unknown }).cause)]).toEqual(["EnrichmentFailed", expect.stringContaining("500")]);
  });
});
