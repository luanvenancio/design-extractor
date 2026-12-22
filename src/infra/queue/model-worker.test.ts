import { afterEach, describe, expect, it } from "bun:test";
import { Effect, Exit, Scope, Semaphore } from "effect";
import type { EnrichmentProducer } from "@infra/search/reprocess";
import { recordLogs } from "@infra/observability/testing";
import { openDatabase } from "@infra/sqlite/db";
import { makeModelWorker } from "./model-worker";

const tick = () => Bun.sleep(20);
const open: Scope.Closeable[] = [];
afterEach(async () => {
  for (const scope of open.splice(0)) await Effect.runPromise(Scope.close(scope, Exit.void));
});

const insert = (db: ReturnType<typeof openDatabase>, id: string, capturedAt: number) =>
  db.run(
    `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, degraded_reasons, screenshot_asset, dom_asset, regions_json)
     VALUES (?, ?, ?, 'h', ?, 'complete', '[]', 's', 'd', '[]')`,
    [id, `https://${id}.example`, `https://${id}.example`, capturedAt],
  );

const setup = async (options: { ids?: string[]; fail?: string; none?: boolean; permit?: Semaphore.Semaphore } = {}) => {
  const db = openDatabase(":memory:");
  (options.ids ?? []).forEach((id, i) => insert(db, id, i + 1));
  const calls: string[] = [];
  let active = 0;
  let peak = 0;
  const producer = (kind: "visual_tags" | "text_embedding"): EnrichmentProducer<unknown> => ({
    kind,
    producer: "fake",
    producerVersion: "v1",
    compute: async (capture) => {
      calls.push(`${capture.id}:${kind}`);
      peak = Math.max(peak, ++active);
      await Bun.sleep(2);
      active -= 1;
      if (options.fail === `${capture.id}:${kind}`) throw new Error("broken");
      return kind === "visual_tags" ? { tags: ["x"] } : { dimensions: 1, vector: [1] };
    },
  });
  const scope = Scope.makeUnsafe();
  open.push(scope);
  const worker = await Effect.runPromise(
    makeModelWorker({
      db,
      producers: async () => (options.none ? [] : [producer("visual_tags"), producer("text_embedding")]),
      permit: options.permit ?? Semaphore.makeUnsafe(1),
    }).pipe(Scope.provide(scope), Effect.provide(recordLogs().layer)),
  );
  const rows = () => (db.query("SELECT COUNT(*) AS n FROM enrichments").get() as { n: number }).n;
  const wake = async () => {
    await Effect.runPromise(worker.wake);
    await tick();
  };
  return { db, calls, rows, wake, peak: () => peak };
};

describe("model worker", () => {
  it("fills in what saved captures lack, newest first, and indexes it", async () => {
    const t = await setup({ ids: ["old", "new"] });
    await tick();
    expect(t.calls).toEqual(["new:visual_tags", "new:text_embedding", "old:visual_tags", "old:text_embedding"]);
    expect(t.rows()).toBe(4);
    expect(t.db.query("SELECT COUNT(*) AS n FROM search_vectors").get()).toEqual({ n: 2 });
  });

  it("picks up a capture after wake", async () => {
    const t = await setup();
    await tick();
    insert(t.db, "late", 1);
    await t.wake();
    expect(t.rows()).toBe(2);
  });

  it("skips a failure and goes on", async () => {
    const t = await setup({ ids: ["a", "b"], fail: "b:visual_tags" });
    await tick();
    await t.wake();
    expect(t.calls.filter((c) => c === "b:visual_tags")).toHaveLength(1);
    expect(t.rows()).toBe(3);
  });

  it("runs one computation at a time, sharing the permit with other model users", async () => {
    const permit = Semaphore.makeUnsafe(1);
    let release = () => {};
    void Effect.runPromise(permit.withPermits(1)(Effect.promise(() => new Promise<void>((resolve) => (release = resolve)))));
    const t = await setup({ ids: ["a", "b"], permit });
    await tick();
    expect(t.calls).toEqual([]);
    release();
    await Bun.sleep(60);
    expect([t.calls.length, t.peak()]).toEqual([4, 1]);
  });

  it("does nothing when no models load", async () => {
    const t = await setup({ ids: ["a"], none: true });
    await tick();
    await t.wake();
    expect([t.calls, t.rows()]).toEqual([[], 0]);
  });
});
