import { Effect } from "effect";
import { describe, expect, it } from "bun:test";
import { openDatabase } from "@infra/sqlite/db";
import { hybridSearch } from "./hybrid-search";

const seed = () => {
  const db = openDatabase(":memory:");
  const now = Date.now();

  const captures = [
    { id: "dark-saas", color: "dark", pageType: "saas_landing", ratio: 2.6 },
    { id: "light-portfolio", color: "light", pageType: "portfolio", ratio: 1.2 },
    { id: "dark-portfolio", color: "dark", pageType: "portfolio", ratio: 1.1 },
  ];

  for (const c of captures) {
    db.run(
      `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset)
       VALUES ('${c.id}', 'https://${c.id}.example', 'https://${c.id}.example', 'h-${c.id}', ${now}, 'complete', 'png:x', 'json:x')`,
    );
    db.run(
      `INSERT INTO search_facets (capture_id, dominant_color_bucket, page_type, density_bucket, typography_ratio, updated_at)
       VALUES ('${c.id}', '${c.color}', '${c.pageType}', 'low', ${c.ratio}, ${now})`,
    );
  }

  db.run(
    `INSERT INTO search_fts (capture_id, title, description, tags, annotations_text) VALUES
     ('dark-saas', 'Acme', 'dark minimalist saas landing page with serif headline', 'dark, minimalist, serif', ''),
     ('light-portfolio', 'Studio X', 'light airy portfolio grid', 'light, portfolio, grid', ''),
     ('dark-portfolio', 'Studio Noir', 'dark moody portfolio with serif type', 'dark, portfolio, serif', '')`,
  );

  const vectorOf = (id: string): number[] =>
    ({
      "dark-saas": [1, 0, 0],
      "light-portfolio": [0, 1, 0],
      "dark-portfolio": [0.9, 0.1, 0],
    })[id]!;

  for (const c of captures) {
    db.run(`INSERT INTO search_vectors (capture_id, kind, producer, vector_json) VALUES (?, 'text', 'test', ?)`, [
      c.id,
      JSON.stringify(vectorOf(c.id)),
    ]);
  }

  return db;
};

describe("hybridSearch", () => {
  it("ranks by text relevance when only text is given", () => {
    const db = seed();
    const results = Effect.runSync(hybridSearch(db, { text: "serif", limit: 5 }));
    const ids = results.map((r) => r.captureId);
    expect(ids).toContain("dark-saas");
    expect(ids).toContain("dark-portfolio");
    expect(ids).not.toContain("light-portfolio");
  });

  it("ranks by vector similarity when only an embedding is given", () => {
    const db = seed();
    const results = Effect.runSync(hybridSearch(db, { embedding: { vector: [1, 0, 0], kind: "text" }, limit: 5 }));
    expect(results[0]?.captureId).toBe("dark-saas");
    expect(results[1]?.captureId).toBe("dark-portfolio");
  });

  it("applies facet filters as a hard pre-filter, not as a scored signal", () => {
    const db = seed();
    const results = Effect.runSync(hybridSearch(db, {
      text: "portfolio",
      facets: { dominantColorBucket: "dark" },
      limit: 5,
    }));
    const ids = results.map((r) => r.captureId);
    expect(ids).toEqual(["dark-portfolio"]);
  });

  it("combines both channels: a capture matching only one channel still competes with 0 from the other", () => {
    const db = seed();
    const results = Effect.runSync(hybridSearch(db, {
      text: "grid",
      embedding: { vector: [1, 0, 0], kind: "text" },
      weights: { text: 0.5, vector: 0.5 },
      limit: 5,
    }));
    // "light-portfolio" only matches text ("grid"); it should still appear,
    // scored at weight*textScore + 0 for the vector channel.
    const lightPortfolio = results.find((r) => r.captureId === "light-portfolio");
    expect(lightPortfolio).toBeDefined();
    expect(lightPortfolio?.vectorScore).toBe(0);
    expect(lightPortfolio?.score).toBeGreaterThan(0);
  });

  it("returns nothing when facets exclude every candidate", () => {
    const db = seed();
    const results = Effect.runSync(hybridSearch(db, {
      text: "serif",
      facets: { pageType: "dashboard" },
      limit: 5,
    }));
    expect(results).toEqual([]);
  });
});
