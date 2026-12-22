import { describe, expect, it } from "bun:test";
import { openDatabase } from "@infra/sqlite/db";
import { createCaptureQueue, takeInterruptedJobs, type JobEvent, type JobOutcome } from "./in-process-queue";

const silent = { info() {}, warn() {}, error() {}, debug() {} };

describe("in-process capture queue", () => {
  it("runs at most `concurrency` jobs at once and reports each state change", async () => {
    const db = openDatabase(":memory:");
    const events: JobEvent[] = [];
    let active = 0;
    let peak = 0;
    const gates: (() => void)[] = [];

    const queue = createCaptureQueue({
      db,
      concurrency: 2,
      logger: silent,
      onEvent: (e) => events.push(e),
      run: async (url): Promise<JobOutcome> => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise<void>((resolve) => gates.push(resolve));
        active -= 1;
        return url.includes("bad") ? { kind: "failure", id: "f" } : { kind: "capture", id: `c-${url}` };
      },
    });

    queue.enqueue(["https://a.example", "https://bad.example", "https://c.example"]);
    expect(queue.pending()).toBe(3);
    await Bun.sleep(5);
    expect(active).toBe(2);
    expect(db.query("SELECT COUNT(*) n FROM capture_jobs").get()).toEqual({ n: 3 });

    while (queue.pending() > 0) {
      gates.splice(0).forEach((open) => open());
      await Bun.sleep(5);
    }

    expect(peak).toBe(2);
    expect(db.query("SELECT COUNT(*) n FROM capture_jobs").get()).toEqual({ n: 0 });
    const final = events.filter((e) => e.state === "done" || e.state === "failed");
    expect(final.map((e) => e.state).sort()).toEqual(["done", "done", "failed"]);
    expect(events.filter((e) => e.state === "queued")).toHaveLength(3);
  });

  it("turns a crashed job into a failed event instead of stalling the queue", async () => {
    const db = openDatabase(":memory:");
    const events: JobEvent[] = [];
    const queue = createCaptureQueue({
      db,
      concurrency: 1,
      logger: silent,
      onEvent: (e) => events.push(e),
      run: async (url) => {
        if (url.includes("boom")) throw new Error("boom");
        return { kind: "capture", id: "ok" };
      },
    });
    queue.enqueue(["https://boom.example", "https://fine.example"]);
    await Bun.sleep(20);
    expect(events.filter((e) => e.state === "failed")).toHaveLength(1);
    expect(events.filter((e) => e.state === "done")).toHaveLength(1);
  });

  it("hands back jobs a previous run never finished, once", () => {
    const db = openDatabase(":memory:");
    db.run(`INSERT INTO capture_jobs (id, url, created_at) VALUES ('j1', 'https://x.example', 5)`);
    expect(takeInterruptedJobs(db)).toEqual([{ id: "j1", url: "https://x.example", createdAt: 5 }]);
    expect(takeInterruptedJobs(db)).toEqual([]);
  });
});
