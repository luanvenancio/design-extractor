import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Effect } from "effect";
import { openDatabase } from "@infra/sqlite/db";
import { hybridSearch } from "./hybrid-search";

const add = (db: ReturnType<typeof openDatabase>, id: string) =>
  db.run("INSERT INTO search_vectors VALUES (?, 'text', 'p', '[1,0]')", [id]);
const found = (db: ReturnType<typeof openDatabase>) =>
  Effect.runSync(hybridSearch(db, { embedding: { vector: [1, 0], kind: "text" } })).map((r) => r.captureId).sort();

describe("vectors kept in memory", () => {
  test("follow writes made here and by another connection", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "vectors-")), "library.db");
    const db = openDatabase(file);
    add(db, "a");
    expect(found(db)).toEqual(["a"]);
    add(db, "b");
    expect(found(db)).toEqual(["a", "b"]);
    const other = openDatabase(file);
    add(other, "c");
    expect(found(db)).toEqual(["a", "b", "c"]);
    other.run("DELETE FROM search_vectors WHERE capture_id = 'a'");
    expect(found(db)).toEqual(["b", "c"]);
    other.close();
    db.close();
  });
});
