import { Effect } from "effect";
import { openDatabase } from "@infra/sqlite/db";
import { hybridSearch } from "@infra/search/hybrid-search";
import { embed, tokensInVocab } from "./embedding";
import { FIXTURES } from "./fixtures";
import { QUERIES } from "./queries";

const seedFixtures = (db: ReturnType<typeof openDatabase>) => {
  const now = Date.now();
  for (const fixture of FIXTURES) {
    db.run(
      `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset)
       VALUES (?, ?, ?, ?, ?, 'complete', 'png:eval', 'json:eval')`,
      [fixture.id, `https://${fixture.id}.eval`, `https://${fixture.id}.eval`, `hash-${fixture.id}`, now],
    );
    db.run(
      `INSERT INTO search_fts (capture_id, title, description, tags, annotations_text) VALUES (?, ?, ?, ?, '')`,
      [fixture.id, fixture.title, fixture.description, fixture.tags.join(", ")],
    );
    db.run(`INSERT INTO search_vectors (capture_id, kind, producer, vector_json) VALUES (?, 'text', 'eval-bow-v1', ?)`, [
      fixture.id,
      JSON.stringify(embed(fixture.tags)),
    ]);
    db.run(
      `INSERT INTO search_facets (capture_id, dominant_color_bucket, page_type, density_bucket, typography_ratio, updated_at)
       VALUES (?, ?, ?, NULL, ?, ?)`,
      [fixture.id, fixture.colorBucket, fixture.pageType, fixture.typographyRatio, now],
    );
  }
};

const ftsMatchQuery = (text: string): string => {
  const tokens = [...new Set(text.toLowerCase().match(/[a-z]+/g) ?? [])];
  return tokens.join(" OR ");
};

export interface EvalRunResult {
  readonly hitRate: number;
  readonly hits: number;
  readonly total: number;
  readonly perQuery: readonly {
    readonly queryId: string;
    readonly text: string;
    readonly hit: boolean;
    readonly expected: readonly string[];
    readonly got: readonly string[];
    readonly knownGap?: string;
    /** Relative gap between result #1 and #2's score. A thin margin means
     * the "hit" is fragile — a small change could flip it. */
    readonly topMargin: number | null;
  }[];
}

export const runEval = (weights?: { text: number; vector: number }): EvalRunResult => {
  const db = openDatabase(":memory:");
  seedFixtures(db);

  const perQuery = QUERIES.map((query) => {
    const results = Effect.runSync(hybridSearch(db, {
      text: ftsMatchQuery(query.text),
      embedding: { vector: embed(tokensInVocab(query.text)), kind: "text" },
      ...(weights ? { weights } : {}),
      limit: 5,
    }));
    const got = results.map((r) => r.captureId);
    const hit = query.expected.some((id) => got.includes(id));
    const [first, second] = results;
    const topMargin =
      first && second && first.score > 0 ? (first.score - second.score) / first.score : first ? 1 : null;
    return {
      queryId: query.id,
      text: query.text,
      hit,
      expected: query.expected,
      got,
      topMargin,
      ...(query.knownGap ? { knownGap: query.knownGap } : {}),
    };
  });

  db.close();

  const hits = perQuery.filter((r) => r.hit).length;
  return { hitRate: hits / QUERIES.length, hits, total: QUERIES.length, perQuery };
};

const main = () => {
  const result = runEval();

  for (const row of result.perQuery) {
    const mark = row.hit ? "PASS" : "FAIL";
    const thin = row.hit && row.topMargin !== null && row.topMargin < 0.1 ? "  [THIN MARGIN]" : "";
    const gapNote = row.knownGap ? "  (known gap: " + row.knownGap + ")" : "";
    console.log(`[${mark}]${thin} ${row.queryId} "${row.text}"`);
    console.log(`       expected: ${row.expected.join(", ")}`);
    console.log(`       got:      ${row.got.join(", ") || "(none)"}${gapNote}`);
  }

  console.log("");
  console.log(`acerto@5: ${result.hits}/${result.total} = ${(result.hitRate * 100).toFixed(1)}%`);

  const knownGapMisses = result.perQuery.filter((r) => !r.hit && r.knownGap).length;
  const unexpectedMisses = result.perQuery.filter((r) => !r.hit && !r.knownGap).length;
  const thinPasses = result.perQuery.filter((r) => r.hit && r.topMargin !== null && r.topMargin < 0.1).length;
  console.log(`  of which ${unexpectedMisses} miss(es) are NOT already-known gaps — those are regressions to chase.`);
  console.log(`  (${knownGapMisses} miss(es) are documented, expected gaps.)`);
  console.log(
    `  ${thinPasses} pass(es) win by under 10% score margin over the runner-up — fragile, not a confident match.`,
  );
  console.log(
    "  A blanket hit-rate hides this; treat thin-margin passes as ties, not victories, when reading the number.",
  );
};

if (import.meta.main) {
  main();
}
