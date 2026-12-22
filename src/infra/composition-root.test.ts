import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Effect } from "effect";
import { loadEnv } from "@config/env";
import { recordLogs } from "@infra/observability/testing";
import { createLibrary } from "./composition-root";


describe("library shutdown", () => {
  it("stops the queue while the database is still open, so a running job goes back in the queue", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "library-"));
    const library = createLibrary(loadEnv({ DATA_DIR: dir }), { onJobEvent: () => {}, observability: recordLogs().layer });
    // nothing listens on this port; the shutdown arrives long before the visit could matter
    await Effect.runPromise(library.queue.enqueue(["http://127.0.0.1:9/"]));
    await library.shutdown();

    const db = new Database(path.join(dir, "library.db"));
    expect(db.query("SELECT state, attempts FROM capture_jobs").all()).toEqual([{ state: "queued", attempts: 0 }]);
    db.close();
  });
});
