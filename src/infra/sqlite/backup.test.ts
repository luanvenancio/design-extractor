import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Effect } from "effect";
import { backupLibrary } from "./backup";
import { createFileBlobStore } from "./blob-store";
import { openDatabase } from "./db";

const temp = () => mkdtempSync(path.join(tmpdir(), "backup-"));

describe("backup", () => {
  test("copies the database and blobs of a library that is open", async () => {
    const from = temp();
    const to = path.join(temp(), "copy");
    const db = openDatabase(path.join(from, "library.db"));
    db.run("INSERT INTO seen_addresses VALUES ('https://a.test', 'c1')");
    const hash = await Effect.runPromise(createFileBlobStore(path.join(from, "blobs")).put(new Uint8Array([1, 2, 3]), "png"));

    await backupLibrary(from, to);

    const copy = openDatabase(path.join(to, "library.db"));
    expect(copy.query("SELECT url FROM seen_addresses").all()).toEqual([{ url: "https://a.test" }]);
    expect(existsSync(createFileBlobStore(path.join(to, "blobs")).pathFor(hash))).toBe(true);
    copy.close();
    db.close();
  });

  test("refuses a folder that already holds something", async () => {
    const from = temp();
    openDatabase(path.join(from, "library.db")).close();
    await expect(backupLibrary(from, from)).rejects.toThrow(/empty/);
  });
});
