import { Effect } from "effect";
import { describe, expect, it } from "bun:test";
import { openDatabase } from "@infra/sqlite/db";
import { collapseByAddress, type AddressHit } from "./collapse-by-address";

const insert = (db: ReturnType<typeof openDatabase>, id: string, url: string) =>
  db.run(
    `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset) VALUES (?, ?, ?, 'h', 1, 'complete', 'a', 'd')`,
    [id, url, url],
  );
const hit = (id: string, score: number): AddressHit => ({ id, kind: "capture", score });

describe("collapseByAddress", () => {
  it("keeps the best version of each address, in place, and counts the rest", () => {
    const db = openDatabase(":memory:");
    insert(db, "a1", "https://a.com");
    insert(db, "a2", "https://a.com");
    insert(db, "a3", "https://a.com");
    insert(db, "b1", "https://b.com");

    const out = Effect.runSync(collapseByAddress(db, [hit("a2", 0.9), hit("b1", 0.8), hit("a1", 0.7), hit("a3", 0.1)]));

    expect(out.map((h) => h.id)).toEqual(["a2", "b1"]);
    expect(out[0]).toMatchObject({ versions: 3, matched: 3 });
    expect(out[1]).toMatchObject({ versions: 1, matched: 1 });
    db.close();
  });

  it("reports versions that did not match, and passes failures through", () => {
    const db = openDatabase(":memory:");
    insert(db, "a1", "https://a.com");
    insert(db, "a2", "https://a.com");
    const failure: AddressHit = { id: "f1", kind: "failure", score: null };

    const out = Effect.runSync(collapseByAddress(db, [failure, hit("a1", 0.5)]));

    expect(out[0]).toEqual(failure);
    expect(out[1]).toMatchObject({ id: "a1", versions: 2, matched: 1 });
    db.close();
  });
});
