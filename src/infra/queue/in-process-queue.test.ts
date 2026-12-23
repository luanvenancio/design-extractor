import { afterEach, describe, expect, it } from "bun:test";
import { Cause, Deferred, Effect, Exit, Scope } from "effect";
import { recordLogs } from "@infra/observability/testing";
import { openDatabase } from "@infra/sqlite/db";
import { createSet, listSets } from "@infra/sqlite/sets-repository";
import { makeCaptureQueue, type JobEvent, type JobOutcome } from "./in-process-queue";

const tick = () => Bun.sleep(5);
const open: Scope.Closeable[] = [];
afterEach(async () => {
  for (const scope of open.splice(0)) await Effect.runPromise(Scope.close(scope, Exit.void));
});

/** A queue whose jobs stay running until the test finishes them. */
const setup = async (pages = 3, db = openDatabase(":memory:")) => {
  const scope = Scope.makeUnsafe();
  open.push(scope);
  const gates = new Map<string, Deferred.Deferred<JobOutcome>>();
  const started: string[] = [];
  const interrupted: string[] = [];
  const events: JobEvent[] = [];
  const queue = await Effect.runPromise(
    makeCaptureQueue({
      db,
      defaultPages: pages,
      onEvent: (e) => events.push(e),
      onInterrupted: () => Effect.void,
      run: (url) =>
        Effect.gen(function* () {
          const gate = yield* Deferred.make<JobOutcome>();
          gates.set(url, gate);
          started.push(url);
          return yield* Deferred.await(gate).pipe(Effect.onInterrupt(() => Effect.sync(() => void interrupted.push(url))));
        }),
    }).pipe(Scope.provide(scope), Effect.provide(recordLogs().layer)),
  );
  const run = <A>(effect: Effect.Effect<A>) => Effect.runPromise(effect);
  const enqueue = async (...urls: string[]) => {
    const jobs = await run(queue.enqueue(urls));
    await tick();
    return jobs;
  };
  const finish = async (url: string) => {
    await run(Deferred.succeed(gates.get(url)!, { kind: "capture", id: `c-${url}` }));
    await tick();
  };
  return { db, scope, queue, run, enqueue, finish, started, interrupted, events };
};

const [A, B, C] = ["https://a.example/", "https://b.example/", "https://c.example/"] as const;

describe("capture queue", () => {
  it("runs at most the page limit and reports each state change", async () => {
    const t = await setup(2);
    await t.enqueue(A, B, C);
    expect(t.started).toEqual([A, B]);
    await t.finish(A);
    expect(t.started).toEqual([A, B, C]);
    expect(t.events.filter((e) => e.url === A).map((e) => e.state)).toEqual(["queued", "running", "done"]);
    expect((await t.run(t.queue.status)).counts).toMatchObject({ done: 1, running: 2, queued: 0 });
  });

  it("adds a captured page to the set it was asked for", async () => {
    const t = await setup();
    Effect.runSync(createSet(t.db, { id: "s", name: "S" }));
    await t.run(t.queue.enqueue([A], "s"));
    await tick();
    t.db.run(
      `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset) VALUES (?, ?, ?, 'h', 1, 'complete', 's', 'd')`,
      [`c-${A}`, "https://a.example", A],
    );
    await t.finish(A);
    expect(Effect.runSync(listSets(t.db))[0]!.urls).toEqual(["https://a.example"]);
  });

  it("runs one page of a site at a time", async () => {
    const t = await setup();
    await t.enqueue(`${A}1`, `${A}2`, B);
    expect(t.started).toEqual([`${A}1`, B]);
    await t.finish(`${A}1`);
    expect(t.started).toEqual([`${A}1`, B, `${A}2`]);
  });

  it("pause stops new starts and lets running jobs finish", async () => {
    const t = await setup(1);
    await t.enqueue(A, B);
    await t.run(t.queue.configure({ paused: true }));
    await t.finish(A);
    expect(t.started).toEqual([A]);
    expect(t.events.at(-1)).toMatchObject({ url: A, state: "done" });
    await t.run(t.queue.configure({ paused: false }));
    await tick();
    expect(t.started).toEqual([A, B]);
  });

  it("raising the limit starts more at once", async () => {
    const t = await setup(1);
    await t.enqueue(A, B, C);
    const status = await t.run(t.queue.configure({ pages: 3 }));
    await tick();
    expect([status.pages, t.started.length]).toEqual([3, 3]);
  });

  it("cancel interrupts a running job and starts the next", async () => {
    const t = await setup(1);
    const [first] = await t.enqueue(A, B);
    expect(await t.run(t.queue.cancel(first!.jobId))).toBe(true);
    await tick();
    expect(t.interrupted).toEqual([A]);
    expect(t.events.filter((e) => e.url === A).at(-1)!.state).toBe("cancelled");
    expect((await t.run(t.queue.status)).counts.cancelled).toBe(1);
    expect(t.started).toEqual([A, B]);
    expect(await t.run(t.queue.cancel(first!.jobId))).toBe(false);
  });

  it("cancelQueued leaves running jobs alone", async () => {
    const t = await setup(1);
    await t.enqueue(A, B, C);
    expect(await t.run(t.queue.cancelQueued)).toBe(2);
    expect((await t.run(t.queue.jobs)).map((j) => [j.url, j.state])).toEqual([[A, "running"]]);
    expect(t.interrupted).toEqual([]);
  });

  it("closing the scope releases running jobs", async () => {
    const t = await setup(1);
    await t.enqueue(A, B);
    await t.run(Scope.close(t.scope, Exit.void));
    await tick();
    expect(t.db.query("SELECT state, attempts FROM capture_jobs ORDER BY rowid").all()).toEqual([
      { state: "queued", attempts: 0 },
      { state: "queued", attempts: 0 },
    ]);
    expect(t.started).toEqual([A]);
  });

  it("starts what an earlier run left queued", async () => {
    const first = await setup(1);
    await first.run(first.queue.configure({ paused: true }));
    await first.enqueue(A);
    await first.run(Scope.close(first.scope, Exit.void));
    first.db.run("DELETE FROM queue_settings");
    const second = await setup(1, first.db);
    await tick();
    expect(second.started).toEqual([A]);
  });

  it("a cancel that arrives after the capture was stored ends done, not cancelled", async () => {
    const scope = Scope.makeUnsafe();
    open.push(scope);
    const events: JobEvent[] = [];
    const queue = await Effect.runPromise(
      makeCaptureQueue({
        db: openDatabase(":memory:"),
        defaultPages: 1,
        onEvent: (e) => events.push(e),
        onInterrupted: () => Effect.void,
        run: (_url, _progress, settled) =>
          Effect.uninterruptible(
            Effect.sleep("30 millis").pipe(
              Effect.map((): JobOutcome => ({ kind: "capture", id: "c" })),
              Effect.tap((outcome) => Effect.sync(() => settled(outcome))),
            ),
          ),
      }).pipe(Scope.provide(scope), Effect.provide(recordLogs().layer)),
    );
    const [job] = await Effect.runPromise(queue.enqueue([A]));
    await tick();
    await Effect.runPromise(queue.cancel(job!.jobId));
    expect(events.map((e) => e.state)).toEqual(["queued", "running", "done"]);
  });

  it("an interrupt that comes with another failure still releases the job", async () => {
    const scope = Scope.makeUnsafe();
    open.push(scope);
    const events: JobEvent[] = [];
    let runs = 0;
    const queue = await Effect.runPromise(
      makeCaptureQueue({
        db: openDatabase(":memory:"),
        defaultPages: 1,
        onEvent: (e) => events.push(e),
        onInterrupted: () => Effect.void,
        run: () =>
          Effect.suspend(() =>
            ++runs === 1 ? Effect.failCause(Cause.combine(Cause.interrupt(1), Cause.die(new Error("late")))) : Effect.never,
          ),
      }).pipe(Scope.provide(scope), Effect.provide(recordLogs().layer)),
    );
    await Effect.runPromise(queue.enqueue([A]));
    await tick();
    expect(events.map((e) => e.state)).not.toContain("failed");
    expect(runs).toBe(2);
  });

  it("keeps scheduling after the database refuses once", async () => {
    const db = openDatabase(":memory:");
    db.run("CREATE TRIGGER busy BEFORE UPDATE ON capture_jobs WHEN NEW.state = 'running' BEGIN SELECT RAISE(ABORT, 'database is locked'); END");
    const t = await setup(1, db);
    await t.enqueue(A);
    expect(t.started).toEqual([]);
    db.run("DROP TRIGGER busy");
    await t.enqueue(B);
    expect(t.started).toEqual([A]);
  });

  it("a crashed job does not stall the queue", async () => {
    const db = openDatabase(":memory:");
    const scope = Scope.makeUnsafe();
    open.push(scope);
    const events: JobEvent[] = [];
    const queue = await Effect.runPromise(
      makeCaptureQueue({
        db,
        defaultPages: 1,
        onEvent: (e) => events.push(e),
        onInterrupted: () => Effect.void,
        run: (url) => (url === A ? Effect.die(new Error("bug")) : Effect.succeed({ kind: "capture" as const, id: "c" })),
      }).pipe(Scope.provide(scope), Effect.provide(recordLogs().layer)),
    );
    await Effect.runPromise(queue.enqueue([A, B]));
    await tick();
    expect(events.filter((e) => e.state !== "queued" && e.state !== "running").map((e) => e.state)).toEqual(["failed", "done"]);
  });
});
