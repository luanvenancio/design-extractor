import { afterEach, describe, expect, it } from "bun:test";
import { Effect, Exit, Scope } from "effect";
import { EnrichmentFailed } from "@core/errors/domain";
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

type Db = ReturnType<typeof openDatabase>;
const setup = async (
  options: { ids?: string[]; fail?: string; none?: boolean; during?: (call: string, db: Db, wake: () => void) => void } = {},
) => {
  const db = openDatabase(":memory:");
  (options.ids ?? []).forEach((id, i) => insert(db, id, i + 1));
  let poke = () => {};
  const statements: string[] = [];
  const prepare = db.query.bind(db);
  db.query = ((sql: string) => (statements.push(sql), prepare(sql))) as typeof db.query;
  const calls: string[] = [];
  const producer = (kind: "visual_tags" | "text_embedding"): EnrichmentProducer<unknown> => ({
    kind,
    producer: "fake",
    producerVersion: "v1",
    compute: (capture) =>
      Effect.gen(function* () {
        calls.push(`${capture.id}:${kind}`);
        options.during?.(`${capture.id}:${kind}`, db, () => poke());
        yield* Effect.sleep("2 millis");
        if (options.fail === `${capture.id}:${kind}`) return yield* new EnrichmentFailed({ kind, cause: "broken" });
        return kind === "visual_tags" ? { tags: ["x"] } : { dimensions: 1, vector: [1] };
      }),
  });
  const told: (string | null)[] = [];
  const scope = Scope.makeUnsafe();
  open.push(scope);
  const worker = await Effect.runPromise(
    makeModelWorker({
      db,
      producers: Effect.sync(() => (options.none ? [] : [producer("visual_tags"), producer("text_embedding")])),
      onBacklog: (b) => told.push(b && `${b.done}/${b.total}`),
    }).pipe(Scope.provide(scope), Effect.provide(recordLogs().layer)),
  );
  poke = () => Effect.runSync(worker.wake);
  const rows = () => (db.query("SELECT COUNT(*) AS n FROM enrichments").get() as { n: number }).n;
  const wake = async () => {
    await Effect.runPromise(worker.wake);
    await tick();
  };
  const listings = () => statements.filter((s) => s.includes("dom_asset") && s.includes("ORDER BY")).length;
  return { db, calls, rows, wake, listings, told };
};

describe("model worker", () => {
  it("fills in what saved captures lack, newest first, and indexes it", async () => {
    const t = await setup({ ids: ["old", "new"] });
    await tick();
    expect(t.calls).toEqual(["new:visual_tags", "new:text_embedding", "old:visual_tags", "old:text_embedding"]);
    expect(t.rows()).toBe(4);
    expect(t.db.query("SELECT COUNT(*) AS n FROM search_vectors").get()).toEqual({ n: 2 });
  });

  it("tells how far a long pass is, and says nothing of a short one", async () => {
    const few = await setup({ ids: ["a", "b"] });
    const many = await setup({ ids: Array.from({ length: 8 }, (_, i) => `c${i}`) });
    await Bun.sleep(400);
    expect(few.told).toEqual([null]);
    expect(many.told).toEqual(["0/8", "1/8", "2/8", "3/8", "4/8", "5/8", "6/8", "7/8", "8/8", null]);
  });

  it("lists what is lacking once per pass, not once per capture", async () => {
    const t = await setup({ ids: ["a", "b", "c"] });
    await Bun.sleep(60);
    expect([t.rows(), t.listings()]).toEqual([6, 1]);
  });

  it("takes a capture saved during a pass next", async () => {
    const t = await setup({
      ids: ["old1", "old2"],
      during: (call, db, wake) => {
        if (call !== "old2:visual_tags") return;
        insert(db, "new", 10);
        wake();
      },
    });
    await Bun.sleep(60);
    expect(t.calls.map((c) => c.split(":")[0])).toEqual(["old2", "old2", "new", "new", "old1", "old1"]);
  });

  it("gives nothing to a capture deleted while another is filled", async () => {
    const t = await setup({
      ids: ["gone", "kept"],
      during: (call, db) => {
        if (call === "kept:visual_tags") db.run("DELETE FROM captures WHERE id = 'gone'");
      },
    });
    await Bun.sleep(60);
    expect(t.calls).toEqual(["kept:visual_tags", "kept:text_embedding"]);
    expect(t.rows()).toBe(2);
  });

  it("stops working on a capture deleted while it is being filled", async () => {
    const t = await setup({
      ids: ["only"],
      during: (call, db) => {
        if (call === "only:visual_tags") db.run("DELETE FROM captures WHERE id = 'only'");
      },
    });
    await Bun.sleep(60);
    expect(t.calls).toEqual(["only:visual_tags"]);
    expect(t.rows()).toBe(0);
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

  it("indexes a capture that has every result but never reached the index", async () => {
    const t = await setup({ ids: ["a"] });
    await tick();
    t.db.run("DELETE FROM search_fts");
    t.db.run(`INSERT INTO enrichments VALUES ('a', 'design_description', 'rule-based', 'v1', 1, '{"text":"blue"}')`);
    await t.wake();
    expect(t.db.query("SELECT capture_id FROM search_fts").all()).toEqual([{ capture_id: "a" }]);
  });

  it("does nothing when no models load", async () => {
    const t = await setup({ ids: ["a"], none: true });
    await tick();
    await t.wake();
    expect([t.calls, t.rows()]).toEqual([[], 0]);
  });
});
