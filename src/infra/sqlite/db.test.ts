import { describe, expect, it } from "bun:test";
import { openDatabase } from "./db";
import { wipeDisposableIndexes } from "./schema";

describe("openDatabase", () => {
  it("creates the source-of-truth tables and the disposable index tables", () => {
    const db = openDatabase(":memory:");

    const tables = db
      .query("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') OR type = 'table'")
      .all() as { name: string }[];
    const names = new Set(tables.map((t) => t.name));

    for (const table of ["captures", "enrichments", "annotations", "search_vectors", "search_facets"]) {
      expect(names.has(table)).toBe(true);
    }

    db.close();
  });

  it("supports FTS5 full-text search over search_fts", () => {
    const db = openDatabase(":memory:");
    db.run(`INSERT INTO search_fts (capture_id, title, description, tags, annotations_text)
            VALUES ('c1', 'Acme SaaS', 'dark minimalist landing page with serif headline', 'dark, minimalist, serif', '')`);

    const rows = db.query(`SELECT capture_id FROM search_fts WHERE search_fts MATCH 'minimalist'`).all() as {
      capture_id: string;
    }[];

    expect(rows).toEqual([{ capture_id: "c1" }]);
    db.close();
  });

  it("wipeDisposableIndexes clears the derived index tables without touching captures", () => {
    const db = openDatabase(":memory:");
    const now = Date.now();
    db.run(
      `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset)
       VALUES ('c1', 'https://example.com', 'https://example.com', 'hash1', ${now}, 'complete', 'png:abc', 'json:def')`,
    );
    db.run(
      `INSERT INTO search_facets (capture_id, dominant_color_bucket, page_type, density_bucket, typography_ratio, updated_at)
       VALUES ('c1', 'dark', 'saas_landing', 'low', 2.4, ${now})`,
    );

    wipeDisposableIndexes(db);

    const facets = db.query("SELECT * FROM search_facets").all();
    const captures = db.query("SELECT * FROM captures").all();

    expect(facets.length).toBe(0);
    expect(captures.length).toBe(1);
    db.close();
  });
});
