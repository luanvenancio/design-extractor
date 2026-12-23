import { beforeEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Effect } from "effect";
import { openDatabase } from "@infra/sqlite/db";
import { createJobStore } from "./job-store";

const run = Effect.runSync;
let store: ReturnType<typeof createJobStore>;
beforeEach(() => {
  store = createJobStore(openDatabase(":memory:"));
});

const onDisk = (use: (file: string) => void) => {
  const dir = mkdtempSync(path.join(tmpdir(), "jobs-"));
  try {
    use(path.join(dir, "library.db"));
  } finally {
    Bun.gc(true);
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows can hold a closed database file a little longer; it is in the temp folder
    }
  }
};

describe("capture job store", () => {
  it("queues one job per page however the address is spelled", () => {
    const first = run(store.add("https://www.a.example/x/?utm_source=n"));
    const again = run(store.add("https://a.example/x"));
    expect([first.created, again.created, again.job.id === first.job.id]).toEqual([true, false, true]);
  });

  it("claims in order, skipping a site that is at its limit", () => {
    for (const u of ["https://a.example/1", "https://a.example/2", "https://b.example/"]) run(store.add(u));
    expect(run(store.claim(1))!.url).toBe("https://a.example/1");
    expect(run(store.claim(1))!.url).toBe("https://b.example/");
    expect(run(store.claim(1))).toBeNull();
  });

  it("counts a site's subdomains against the same limit", () => {
    for (const u of ["https://acme.dev", "https://docs.acme.dev"]) run(store.add(u));
    expect(run(store.claim(1))!.url).toBe("https://acme.dev");
    expect(run(store.claim(1))).toBeNull();
  });

  it("resumes after one unclean stop and fails after two", () => {
    run(store.add("https://a.example"));
    run(store.claim(1));
    expect(run(store.recover())).toEqual([]);
    expect(run(store.counts()).queued).toBe(1);
    run(store.claim(1));
    expect(run(store.recover())).toHaveLength(1);
    expect(run(store.counts()).failed).toBe(1);
  });

  it("does not count a clean stop", () => {
    run(store.add("https://a.example"));
    for (let i = 0; i < 3; i++) run(store.release(run(store.claim(1))!.id));
    expect(run(store.open())[0]!.attempts).toBe(0);
  });

  it("lists running jobs first and cancels only the queued ones", () => {
    for (const u of ["https://a.example", "https://b.example", "https://c.example"]) run(store.add(u));
    run(store.release(run(store.claim(1))!.id));
    run(store.finish(run(store.claim(1))!.id, "done"));
    run(store.claim(1));
    expect(run(store.open()).map((j) => [j.url, j.state])).toEqual([["https://b.example", "running"], ["https://c.example", "queued"]]);
    expect(run(store.cancelQueued()).map((j) => j.url)).toEqual(["https://c.example"]);
    expect(run(store.counts())).toEqual({ queued: 0, running: 1, done: 1, failed: 0, unchanged: 0, cancelled: 1 });
  });

  it("keeps counts until the next import starts", () => {
    run(store.add("https://a.example"));
    run(store.finish(run(store.claim(1))!.id, "done"));
    expect(run(store.counts()).done).toBe(1);
    run(store.add("https://b.example"));
    expect([run(store.counts()).done, run(store.counts()).queued]).toEqual([0, 1]);
  });

  it("says when the current import was asked for", () => {
    expect(run(store.since())).toBeNull();
    run(store.add("https://a.example"));
    const first = run(store.since())!;
    run(store.add("https://b.example"));
    expect(run(store.since())).toBe(first);
  });

  it("opens a library from before the change", () => {
    onDisk((file) => {
      const old = new Database(file);
      old.run("CREATE TABLE capture_jobs (id TEXT PRIMARY KEY, url TEXT NOT NULL, created_at INTEGER NOT NULL)");
      old.run("INSERT INTO capture_jobs VALUES ('j1', 'https://www.a.example/x', 5)");
      old.close();
      const db = openDatabase(file);
      const resumed = createJobStore(db);
      expect(run(resumed.recover())).toEqual([]);
      expect(run(resumed.open())).toMatchObject([{ id: "j1", state: "queued", site: "a.example", createdAt: 5 }]);
      expect(run(resumed.add("https://a.example/x")).created).toBe(false);
      db.close();
    });
  });

  it("keeps settings across reopen", () => {
    onDisk((file) => {
      const defaults = { paused: false, pages: 3, perSite: 1 };
      const first = openDatabase(file);
      run(createJobStore(first).saveSettings({ paused: true, pages: 5 }));
      first.close();
      const second = openDatabase(file);
      expect(run(createJobStore(second).settings(defaults))).toEqual({ paused: true, pages: 5, perSite: 1 });
      second.close();
    });
  });
});
