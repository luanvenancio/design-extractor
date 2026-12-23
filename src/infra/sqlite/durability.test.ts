import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, statSync, truncateSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Effect } from "effect";
import { createFileBlobStore } from "./blob-store";
import { openDatabase } from "./db";
import { lockLibrary } from "./library-lock";

const temp = () => mkdtempSync(path.join(tmpdir(), "durability-"));

describe("blob store", () => {
  test("saving the same bytes again repairs a file that was cut short", async () => {
    const blobs = createFileBlobStore(temp());
    const bytes = new Uint8Array(1000).fill(7);
    const hash = await Effect.runPromise(blobs.put(bytes, "png"));
    truncateSync(blobs.pathFor(hash), 10);
    await Effect.runPromise(blobs.put(bytes, "png"));
    expect(statSync(blobs.pathFor(hash)).size).toBe(1000);
    expect(readdirSync(path.dirname(blobs.pathFor(hash)))).toHaveLength(1);
  });
});

describe("library lock", () => {
  test("a second holder of the same folder is refused until the first lets go", () => {
    const dir = temp();
    const release = lockLibrary(dir);
    expect(() => lockLibrary(dir)).toThrow(/already/);
    release();
    lockLibrary(dir)();
  });
});

describe("database", () => {
  test("waits for another writer instead of failing at once", () => {
    const db = openDatabase(path.join(temp(), "library.db"));
    expect(db.query("PRAGMA busy_timeout").get()).toEqual({ timeout: 5000 });
    db.close();
  });
});
