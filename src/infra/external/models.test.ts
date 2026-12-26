import { describe, expect, it } from "bun:test";
import { Effect, Fiber } from "effect";
import { recordLogs } from "@infra/observability/testing";
import type { ModelFiles } from "./model-files";
import { makeModels, type ModelBackend } from "./models";


/** Each call takes a moment and is recorded, with how many were running at once. */
const fakeBackend = () => {
  const log: string[] = [];
  let active = 0;
  let peak = 0;
  const work = async <A>(name: string, value: A) => {
    peak = Math.max(peak, ++active);
    await Bun.sleep(10);
    active -= 1;
    log.push(name);
    return value;
  };
  const backend: ModelBackend = {
    generateEmbedding: (text) => work(text, [1]),
    embedTextForImages: (text) => work(text, [1]),
    embedImage: (path) => work(path, [1]),
  };
  return { backend, log, peak: () => peak };
};

const modelsFor = (backend: ModelBackend) => Effect.runPromise(makeModels({ load: async () => backend }));

describe("models", () => {
  it("runs one inference at a time, whoever asks", async () => {
    const t = fakeBackend();
    const models = await modelsFor(t.backend);
    await Effect.runPromise(
      Effect.all([models.embedImage("a"), models.embedText("b"), models.embedImage("c"), models.embedForImages("d")], { concurrency: "unbounded" }),
    );
    expect([t.log.length, t.peak()]).toEqual([4, 1]);
  });

  it("serves a search that arrives during a backfill before the backfill's next call", async () => {
    const t = fakeBackend();
    const models = await modelsFor(t.backend);
    const backfill = Effect.forEach(["w1", "w2", "w3"], (n) => models.embedImage(n));
    const search = Effect.sleep("5 millis").pipe(Effect.andThen(models.embedText("search")));
    await Effect.runPromise(Effect.all([backfill, search], { concurrency: 2 }));
    expect(t.log).toEqual(["w1", "search", "w2", "w3"]);
  });

  it("keeps the permit until an abandoned call has really finished", async () => {
    const t = fakeBackend();
    const models = await modelsFor(t.backend);
    const first = Effect.runFork(models.embedImage("abandoned"));
    await Bun.sleep(3);
    await Effect.runPromise(Fiber.interrupt(first));
    await Effect.runPromise(models.embedImage("next"));
    expect([t.log, t.peak()]).toEqual([["abandoned", "next"], 1]);
  });

  it("answers not ready when loading fails, and tries again on the next use", async () => {
    const t = fakeBackend();
    let attempts = 0;
    const models = await Effect.runPromise(
      makeModels({
        load: async () => {
          if (++attempts === 1) throw new Error("corrupt download");
          return t.backend;
        },
      }),
    );
    expect(await Effect.runPromise(models.ready)).toBe(false);
    expect(await Effect.runPromise(models.ready)).toBe(true);
    expect(attempts).toBe(2);
  });

  describe("while the files are on their way", () => {
    const setup = async (get: ModelFiles["get"]) => {
      const t = fakeBackend();
      const told: string[] = [];
      let here = false;
      const files: ModelFiles = { present: () => here, progress: () => ({ done: 3, total: 10 }), get: async (onBytes) => (await get(onBytes), void (here = true)) };
      const models = await Effect.runPromise(makeModels({ load: async () => t.backend, files, onStatus: (s) => told.push(s.at) }));
      const prepare = () => Effect.runPromise(models.prepare.pipe(Effect.provide(recordLogs().layer)));
      return { models, prepare, told };
    };

    it("answers at once that there are no models, and has them when the download ends", async () => {
      let finish = () => {};
      const t = await setup(() => new Promise((resolve) => (finish = resolve)));
      const preparing = t.prepare();
      expect(await Effect.runPromise(Effect.flip(t.models.embedText("hello")))).toMatchObject({ _tag: "ModelUnavailable" });
      expect(await Effect.runPromise(t.models.ready)).toBe(false);
      finish();
      await preparing;
      expect(await Effect.runPromise(t.models.embedText("hello"))).toEqual([1]);
      expect(t.told).toEqual(["getting", "ready"]);
    });

    it("says it stopped when the download gives up, and carries on when asked again", async () => {
      let attempts = 0;
      const t = await setup(async () => {
        if (++attempts === 1) throw new Error("offline");
      });
      await t.prepare();
      expect(t.models.status()).toEqual({ at: "stopped", done: 3, total: 10 });
      await t.prepare();
      expect(t.models.status()).toEqual({ at: "ready" });
    });

    it("downloads once, however many ask", async () => {
      let downloads = 0;
      const t = await setup(async () => {
        downloads += 1;
        await Bun.sleep(5);
      });
      await Promise.all([t.prepare(), t.prepare(), t.prepare()]);
      expect(downloads).toBe(1);
    });
  });

  it("reports a failed inference with its own type", async () => {
    const t = fakeBackend();
    const models = await modelsFor({ ...t.backend, generateEmbedding: async () => Promise.reject(new Error("bad tensor")) });
    const error = await Effect.runPromise(Effect.flip(models.embedText("hello")));
    expect(error).toMatchObject({ _tag: "InferenceFailed", task: "embedding", input: "hello" });
  });
});
