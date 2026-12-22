import { Effect } from "effect";
import { describe, expect, it } from "bun:test";
import { openDatabase } from "./db";
import { deleteCapture, getHistory, listCaptures } from "./library-queries";

const add = (db: ReturnType<typeof openDatabase>, id: string, url: string, at: number, hash: string, heading: string, colors: string[]) => {
  db.run(
    `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset) VALUES (?, ?, ?, ?, ?, 'complete', 'a', 'd')`,
    [id, url, url, hash, at],
  );
  const signals = { title: id, seoDescription: null, pageHeight: 1000 + at, mainContentWidth: 800, headingFont: { family: heading, weight: 600 }, bodyFont: { family: "Inter", weight: 400 }, dominantColors: [], pageType: "saas" };
  db.run(`INSERT INTO enrichments VALUES (?, 'signals', 'p', '1', ?, ?)`, [id, at, JSON.stringify(signals)]);
  db.run(`INSERT INTO enrichments VALUES (?, 'color_palette', 'p', '1', ?, ?)`, [id, at, JSON.stringify({ colors: colors.map((hex) => ({ hex, share: 0.1, x: 0, y: 0 })) })]);
};

describe("capture history", () => {
  const build = () => {
    const db = openDatabase(":memory:");
    add(db, "a1", "https://a.example", 1, "h1", "Inter", ["#101010", "#f2f2f2"]);
    add(db, "a2", "https://a.example", 2, "h1", "Inter", ["#101010", "#f2f2f2"]);
    add(db, "a3", "https://a.example", 3, "h3", "Lora", ["#101010", "#ff0000"]);
    add(db, "b1", "https://b.example", 4, "hb", "Inter", ["#000000"]);
    return db;
  };

  it("lists one card per address with its version count, and every version on request", () => {
    const db = build();
    const list = Effect.runSync(listCaptures(db));
    expect(list.map((c) => [c.id, c.versions])).toEqual([["b1", 1], ["a3", 3]]);
    expect(Effect.runSync(listCaptures(db, { all: true }))).toHaveLength(4);
    const older = Effect.runSync(listCaptures(db, { ids: ["a1"] }));
    expect(older[0]?.older).toBe(true);
    expect(older[0]?.versions).toBe(3);
  });

  it("says nothing changed when the content hash is equal, and what changed otherwise", () => {
    const h = Effect.runSync(getHistory(build(), "a1"))!;
    expect(h.versions.map((v) => v.id)).toEqual(["a3", "a2", "a1"]);
    expect(h.versions[2]!.changes).toBeNull();
    expect(h.versions[1]!.changes!.same).toBe(true);
    const c = h.versions[0]!.changes!;
    expect(c.same).toBe(false);
    expect(c.fonts).toEqual([{ role: "Headings", from: "Inter", to: "Lora" }]);
    expect(c.palette.added).toEqual(["#ff0000"]);
    expect(c.palette.removed).toEqual(["#f2f2f2"]);
    expect(c.pageHeight).toEqual({ from: 1002, to: 1003 });
  });

  it("deletes one version and what hangs on it, leaving the others", () => {
    const db = build();
    expect(Effect.runSync(deleteCapture(db, "a3"))).toBe(true);
    expect(Effect.runSync(deleteCapture(db, "a3"))).toBe(false);
    expect(Effect.runSync(listCaptures(db)).map((c) => [c.id, c.versions])).toEqual([["b1", 1], ["a2", 2]]);
    expect(db.query(`SELECT COUNT(*) AS n FROM enrichments WHERE capture_id = 'a3'`).get()).toEqual({ n: 0 });
  });
});
