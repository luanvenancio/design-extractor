import { Effect } from "effect";
import { describe, expect, it } from "bun:test";
import { openDatabase } from "@infra/sqlite/db";
import { hybridSearch, similarAddresses, similarCaptures } from "./hybrid-search";

const seed = () => {
  const db = openDatabase(":memory:");
  const vectors: Record<string, number[]> = {
    a: [1, 0, 0],
    "a-again": [1, 0, 0], // a second version of the same address
    near: [0.8, 0.6, 0],
    far: [0, 0, 1],
  };
  for (const [id, v] of Object.entries(vectors)) {
    db.run(
      `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset)
       VALUES (?, 'https://x.example', 'https://x.example', ?, 1, 'complete', 'png:x', 'json:x')`,
      [id, `h-${id}`],
    );
    db.run(`INSERT INTO search_vectors (capture_id, kind, producer, vector_json) VALUES (?, 'visual', 't', ?)`, [id, JSON.stringify(v)]);
  }
  return db;
};

describe("visual channel", () => {
  it("matches by look above the floor only", () => {
    const hits = Effect.runSync(hybridSearch(seed(), { visual: { vector: [1, 0, 0], floor: 0.5 }, limit: 10 }));
    expect(hits.map((h) => h.captureId).sort()).toEqual(["a", "a-again", "near"]);
    expect(hits.every((h) => h.visualScore >= 0.5 && h.score > 0)).toBe(true);
  });

  it("returns nothing when no screenshot is similar enough", () => {
    expect(Effect.runSync(hybridSearch(seed(), { visual: { vector: [0, 1, 0], floor: 0.9 }, limit: 10 }))).toEqual([]);
  });

  it("can leave captures out", () => {
    const hits = Effect.runSync(hybridSearch(seed(), { visual: { vector: [1, 0, 0], floor: 0.5 }, exclude: new Set(["a"]), limit: 10 }));
    expect(hits.map((h) => h.captureId)).not.toContain("a");
  });
});

describe("similarCaptures", () => {
  it("lists the closest screenshots, never the capture itself, versions of one address included", () => {
    const hits = Effect.runSync(similarCaptures(seed(), "a", { limit: 5, floor: 0.5 }));
    expect(hits.map((h) => h.captureId)).toEqual(["a-again", "near"]);
  });

  it("is empty for a capture without an image vector", () => {
    expect(Effect.runSync(similarCaptures(seed(), "missing", { limit: 5, floor: 0 }))).toEqual([]);
  });
});

describe("similarAddresses", () => {
  it("names each address by its newest capture, labels an older match, skips the seed's own address and block pages", () => {
    const db = openDatabase(":memory:");
    const add = (id: string, url: string, at: number, v: number[], status = "complete") => {
      db.run(
        `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset)
         VALUES (?, ?, ?, ?, ?, ?, 'png:x', 'json:x')`,
        [id, url, url, `h-${id}`, at, status],
      );
      db.run(`INSERT INTO search_vectors (capture_id, kind, producer, vector_json) VALUES (?, 'visual', 't', ?)`, [id, JSON.stringify(v)]);
    };
    add("seed-old", "https://seed.example", 1, [1, 0, 0]);
    add("seed-new", "https://seed.example", 2, [0, 1, 0]);
    add("other-old", "https://other.example", 1, [1, 0, 0]); // this version matches...
    add("other-new", "https://other.example", 2, [0, 0, 1]); // ...but the canvas shows this one
    add("fresh", "https://fresh.example", 1, [0.9, 0.1, 0]);
    add("blocked-1", "https://b.example", 1, [1, 0, 0], "blocked");

    const hits = Effect.runSync(similarAddresses(db, "seed-old", { limit: 10, floor: 0.5 }));
    expect(hits.map((h) => h.id)).toEqual(["other-new", "fresh"]);
    expect(hits[0]).toMatchObject({ matchedId: "other-old", older: true });
    expect(hits[1]).not.toHaveProperty("older");
  });
});
