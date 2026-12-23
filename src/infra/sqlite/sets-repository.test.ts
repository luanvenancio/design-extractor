import { beforeEach, describe, expect, it } from "bun:test";
import type { Database } from "bun:sqlite";
import { Effect } from "effect";
import { openDatabase } from "./db";
import { changeSetPages, createSet, deleteSet, listSets, updateSet } from "./sets-repository";

const run = Effect.runSync;
let db: Database;
beforeEach(() => {
  db = openDatabase(":memory:");
});

const A = "https://a.example/x";

describe("sets", () => {
  it("keeps a page in several sets", () => {
    run(createSet(db, { id: "1", name: "One", urls: [A], createdAt: 1 }));
    run(createSet(db, { id: "2", name: "Two", urls: [A], createdAt: 2 }));
    expect(run(listSets(db)).map((s) => [s.name, s.urls])).toEqual([["One", [A]], ["Two", [A]]]);
  });

  it("adding twice keeps one, in first-added order", () => {
    run(createSet(db, { id: "1", name: "One" }));
    run(changeSetPages(db, "1", { add: [A, "https://b.example"] }));
    const after = run(changeSetPages(db, "1", { add: ["https://c.example", A] }))!;
    expect(after.urls).toEqual([A, "https://b.example", "https://c.example"]);
    expect(run(changeSetPages(db, "1", { remove: [A] }))!.urls).toEqual(["https://b.example", "https://c.example"]);
    expect(run(changeSetPages(db, "nope", { add: [A] }))).toBeNull();
  });

  it("normalizes the address", () => {
    run(createSet(db, { id: "1", name: "One", urls: ["https://www.a.example/x?utm_source=1"] }));
    expect(run(changeSetPages(db, "1", { add: [A] }))!.urls).toEqual([A]);
    expect(run(changeSetPages(db, "1", { remove: ["https://www.a.example/x/"] }))!.urls).toEqual([]);
  });

  it("deleting a set leaves captures", () => {
    db.run(
      `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset) VALUES ('c', ?, ?, 'h', 1, 'complete', 's', 'd')`,
      [A, A],
    );
    run(createSet(db, { id: "1", name: "One", urls: [A] }));
    expect(run(deleteSet(db, "1"))).toBe(true);
    expect(run(deleteSet(db, "1"))).toBe(false);
    expect(run(listSets(db))).toEqual([]);
    expect(db.query("SELECT COUNT(*) AS n FROM captures").get()).toEqual({ n: 1 });
    expect(db.query("SELECT COUNT(*) AS n FROM set_pages").get()).toEqual({ n: 0 });
  });

  it("archived sets are listed with archived true", () => {
    run(createSet(db, { id: "1", name: "One" }));
    expect(run(updateSet(db, "1", { archived: true }))).toMatchObject({ name: "One", archived: true });
    expect(run(listSets(db))[0]!.archived).toBe(true);
    expect(run(updateSet(db, "1", { archived: false, name: "Uno" }))).toMatchObject({ name: "Uno", archived: false });
    expect(run(updateSet(db, "nope", { name: "x" }))).toBeNull();
  });

  it("creating with a known id after a delete restores name, pages and createdAt", () => {
    const made = run(createSet(db, { id: "1", name: "One", urls: [A, "https://b.example"], createdAt: 7 }));
    run(deleteSet(db, "1"));
    expect(run(createSet(db, made))).toEqual(made);
  });

  it("the same id again changes nothing", () => {
    const made = run(createSet(db, { id: "1", name: "One", urls: [A] }));
    expect(run(createSet(db, { id: "1", name: "Other", urls: ["https://b.example"] }))).toEqual(made);
  });
});
