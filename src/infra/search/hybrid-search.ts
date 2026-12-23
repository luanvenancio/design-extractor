import { Effect } from "effect";
import type { DatabaseError } from "@core/errors/domain";
import { query } from "@infra/sqlite/query";
import type { Database } from "bun:sqlite";

export interface SearchFacetFilter {
  readonly dominantColorBucket?: string;
  readonly pageType?: string;
  readonly densityBucket?: string;
  /** Style of the heading font (the body font when there is no heading font): serif, sans or mono. */
  readonly fontStyle?: string;
  readonly typographyRatioMin?: number;
  readonly typographyRatioMax?: number;
}

export interface SearchQuery {
  readonly text?: string;
  readonly embedding?: { readonly vector: readonly number[]; readonly kind: "text" | "visual" };
  readonly facets?: SearchFacetFilter;
  /** Only these captures may match (already narrowed by filters the facets table cannot answer, such as palette or font name). */
  readonly restrictTo?: ReadonlySet<string>;
  /** These never match (block pages, by default). */
  readonly exclude?: ReadonlySet<string>;
  /** A sentence in the image model's space: matches captures by how their screenshot looks. Below `floor` a capture does not match. */
  readonly visual?: { readonly vector: readonly number[]; readonly floor: number; readonly margin?: number };
  readonly weights?: { readonly text: number; readonly vector: number; readonly visual?: number };
  readonly limit?: number;
}

export interface SearchResult {
  readonly captureId: string;
  readonly score: number;
  readonly textScore: number;
  readonly vectorScore: number;
  /** Raw cosine between the query and the screenshot vector; 0 when it did not match by look. */
  readonly visualScore: number;
}

const DEFAULT_WEIGHTS = { text: 0.4, vector: 0.6 };
/** With a look channel: words stay important, the description's meaning counts least (it was close to random in the 10 Oct trial). */
const WEIGHTS_WITH_VISUAL = { text: 0.35, vector: 0.15, visual: 0.5 };
const CANDIDATE_POOL_SIZE = 50;

const cosineSimilarity = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
};

type Vectors = readonly { readonly captureId: string; readonly vector: Float32Array }[];

const cache = new WeakMap<Database, { stamp: string; kinds: Map<string, Vectors> }>();

/**
 * One kind's vectors, parsed once and kept until the database changes: `data_version` moves when
 * another connection writes, `total_changes` when this one does.
 */
const vectorsOf = (db: Database, kind: "text" | "visual"): Vectors => {
  const version = (db.query("PRAGMA data_version").get() as { data_version: number }).data_version;
  const changes = (db.query("SELECT total_changes() AS n").get() as { n: number }).n;
  const stamp = `${version} ${changes}`;
  let held = cache.get(db);
  if (held?.stamp !== stamp) cache.set(db, (held = { stamp, kinds: new Map() }));
  let vectors = held.kinds.get(kind);
  if (!vectors) {
    const rows = db.query("SELECT capture_id, vector_json FROM search_vectors WHERE kind = ?").all(kind) as { capture_id: string; vector_json: string }[];
    vectors = rows.map((r) => ({ captureId: r.capture_id, vector: Float32Array.from(JSON.parse(r.vector_json) as number[]) }));
    held.kinds.set(kind, vectors);
  }
  return vectors;
};

const minMaxNormalize = (values: Map<string, number>): Map<string, number> => {
  const nums = [...values.values()];
  if (nums.length === 0) return new Map();
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  if (max === min) return new Map([...values.keys()].map((k) => [k, 1]));
  return new Map([...values.entries()].map(([k, v]) => [k, (v - min) / (max - min)]));
};

const facetIdsFor = (db: Database, facets: SearchFacetFilter): Set<string> | null => {
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (facets.dominantColorBucket !== undefined) {
    clauses.push("dominant_color_bucket = ?");
    params.push(facets.dominantColorBucket);
  }
  if (facets.pageType !== undefined) {
    clauses.push("page_type = ?");
    params.push(facets.pageType);
  }
  if (facets.fontStyle !== undefined) {
    clauses.push("font_style = ?");
    params.push(facets.fontStyle);
  }
  if (facets.densityBucket !== undefined) {
    clauses.push("density_bucket = ?");
    params.push(facets.densityBucket);
  }
  if (facets.typographyRatioMin !== undefined) {
    clauses.push("typography_ratio >= ?");
    params.push(facets.typographyRatioMin);
  }
  if (facets.typographyRatioMax !== undefined) {
    clauses.push("typography_ratio <= ?");
    params.push(facets.typographyRatioMax);
  }

  if (clauses.length === 0) return null;

  const rows = db
    .query(`SELECT capture_id FROM search_facets WHERE ${clauses.join(" AND ")}`)
    .all(...params) as { capture_id: string }[];
  return new Set(rows.map((r) => r.capture_id));
};

export const facetCandidates = (db: Database, facets: SearchFacetFilter): Effect.Effect<Set<string> | null, DatabaseError> =>
  query("search.facets", () => facetIdsFor(db, facets));

/**
 * How much a word counts by where it is, in the columns' order (capture_id is not searched): the user's
 * note, then the title and address; what the page says and the generated description count least.
 */
const COLUMN_WEIGHTS = "0, 8, 0.5, 3, 10, 6, 3, 2, 3, 1";

const textCandidates = (db: Database, text: string, exclude: number): Map<string, number> => {
  // FTS5's bm25() is "lower is better" (often negative); we only need its
  // ordering, so raw values are fine as an intermediate before normalizing.
  const rows = db
    .query(
      `SELECT capture_id, bm25(search_fts, ${COLUMN_WEIGHTS}) AS raw_score FROM search_fts
       WHERE search_fts MATCH ? ORDER BY raw_score LIMIT ${CANDIDATE_POOL_SIZE + exclude}`,
    )
    .all(text) as { capture_id: string; raw_score: number }[];
  // spread over 0.1..1, not 0..1: the weakest word match must stay above 0, which means "no word match"
  const spread = minMaxNormalize(new Map(rows.map((r) => [r.capture_id, -r.raw_score])));
  return new Map([...spread].map(([id, v]) => [id, 0.1 + 0.9 * v]));
};

const vectorCandidates = (
  db: Database,
  embedding: { readonly vector: readonly number[]; readonly kind: "text" | "visual" },
): Map<string, number> => {
  const scored = vectorsOf(db, embedding.kind)
    .map((r) => ({ captureId: r.captureId, score: cosineSimilarity(embedding.vector, r.vector) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, CANDIDATE_POOL_SIZE);

  return new Map(scored.map((r) => [r.captureId, r.score]));
};

/** Captures whose screenshot vector is at least `floor` similar to the query, scored 0.1..1 among themselves; raw cosines kept aside. */
const visualCandidates = (
  db: Database,
  visual: { readonly vector: readonly number[]; readonly floor: number; readonly margin?: number },
  exclude: ReadonlySet<string>,
): { scores: Map<string, number>; cosines: Map<string, number> } => {
  const cosines = new Map(
    vectorsOf(db, "visual")
      .filter((r) => !exclude.has(r.captureId))
      .map((r) => [r.captureId, cosineSimilarity(visual.vector, r.vector)] as [string, number])
      .filter(([, cos]) => cos >= visual.floor)
      .sort((a, b) => b[1] - a[1])
      .slice(0, CANDIDATE_POOL_SIZE),
  );
  // also drop what trails the best match by more than `margin`: when the best is weak the rest is noise
  const best = Math.max(...cosines.values(), -1);
  for (const [id, cos] of cosines) if (cos < best - (visual.margin ?? Infinity)) cosines.delete(id);
  const spread = minMaxNormalize(cosines);
  return { scores: new Map([...spread].map(([id, v]) => [id, 0.1 + 0.9 * v])), cosines };
};

/**
 * "More like this": the captures whose screenshot vector is closest to this one's, best first,
 * leaving out the capture itself and anything below `floor`. Empty when the capture has no image vector.
 */
const closest = (
  db: Database,
  captureId: string,
  options: { readonly limit: number; readonly floor: number; readonly exclude?: ReadonlySet<string> },
): { captureId: string; score: number }[] => {
  const vectors = vectorsOf(db, "visual");
  const seed = vectors.find((r) => r.captureId === captureId)?.vector;
  if (!seed) return [];
  return vectors
    .filter((r) => r.captureId !== captureId && !options.exclude?.has(r.captureId))
    .map((r) => ({ captureId: r.captureId, score: cosineSimilarity(seed, r.vector) }))
    .filter((r) => r.score >= options.floor)
    .sort((a, b) => b.score - a.score)
    .slice(0, options.limit);
};

export const similarCaptures = (
  db: Database,
  captureId: string,
  options: Parameters<typeof closest>[2],
): Effect.Effect<{ captureId: string; score: number }[], DatabaseError> => query("search.similarCaptures", () => closest(db, captureId, options));

/**
 * "More like this" as the canvas shows it: one result per address, named by the address's newest capture,
 * which is the card on the canvas. When an older version is what matched, `matchedId` says which and `older` is set.
 * The seed's own site never appears (stripe.com/en-br is no answer to "like stripe.com"). A result whose newest
 * capture is blocked is left out, and so is a match on a blank screenshot, which only resembles other blank ones.
 */
export const similarAddresses = (
  db: Database,
  captureId: string,
  options: { readonly limit: number; readonly floor: number },
): Effect.Effect<{ id: string; score: number; matchedId?: string; older?: true }[], DatabaseError> =>
  query("search.similarAddresses", (): { id: string; score: number; matchedId?: string; older?: true }[] => {
    const info = db.prepare(`SELECT c.url, c.status, c.degraded_reasons AS reasons, (SELECT x.id FROM captures x WHERE x.url = c.url ORDER BY x.captured_at DESC, x.rowid DESC LIMIT 1) AS newest
         FROM captures c WHERE c.id = ?`);
    const newestOf = (id: string) => info.get(id) as { url: string; status: string; reasons: string; newest: string } | null;
    const site = (url: string) => URL.parse(url)?.hostname.replace(/^www./, "") ?? url;
    const blank = (row: { reasons: string }) => row.reasons.includes("blank_screenshot");
    const seed = newestOf(captureId);
    if (!seed || blank(seed)) return [];
    const best = new Map<string, { id: string; score: number; matchedId: string }>();
    for (const hit of closest(db, captureId, { limit: 10_000, floor: options.floor })) {
      const row = newestOf(hit.captureId);
      if (!row || site(row.url) === site(seed.url) || blank(row)) continue;
      const newest = newestOf(row.newest);
      if (!newest || newest.status === "blocked") continue;
      if (!best.has(row.url)) best.set(row.url, { id: row.newest, score: hit.score, matchedId: hit.captureId });
    }
    return [...best.values()].slice(0, options.limit).map((b) => ({
      id: b.id,
      score: b.score,
      ...(b.matchedId !== b.id ? { matchedId: b.matchedId, older: true as const } : {}),
    }));
  });

/**
 * Combines three independent signals into one ranked list:
 *  - facets are a hard pre-filter (structured fields must match, not scored)
 *  - text and vector are weighted, min-max-normalized similarity signals,
 *    unioned (a capture matching only one channel still competes, with 0
 *    contribution from the missing channel)
 */
export const hybridSearch = (db: Database, q: SearchQuery): Effect.Effect<SearchResult[], DatabaseError> =>
  query("search.hybrid", (): SearchResult[] => {
    const weights: { text: number; vector: number; visual?: number } = q.weights ?? (q.visual ? WEIGHTS_WITH_VISUAL : DEFAULT_WEIGHTS);
    const facetIds = q.facets ? facetIdsFor(db, q.facets) : null;
    const allowedIds = q.restrictTo ? (facetIds ? new Set([...facetIds].filter((id) => q.restrictTo!.has(id))) : q.restrictTo) : facetIds;
    const exclude = q.exclude ?? new Set<string>();
  
    const textScores = q.text ? textCandidates(db, q.text, exclude.size) : new Map<string, number>();
    const vectorScores = q.embedding ? vectorCandidates(db, q.embedding) : new Map<string, number>();
  
    const visual = q.visual ? visualCandidates(db, q.visual, exclude) : null;
    const unionIds = new Set([...textScores.keys(), ...vectorScores.keys(), ...(visual?.scores.keys() ?? [])]);
  
    const results: SearchResult[] = [];
    for (const captureId of unionIds) {
      if (allowedIds && !allowedIds.has(captureId)) continue;
      if (exclude.has(captureId)) continue;
      const textScore = textScores.get(captureId) ?? 0;
      const vectorScore = vectorScores.get(captureId) ?? 0;
      const visualScore = visual?.scores.get(captureId) ?? 0;
      results.push({
        captureId,
        textScore,
        vectorScore,
        visualScore: visual?.cosines.get(captureId) ?? 0,
        score: weights.text * textScore + weights.vector * vectorScore + (weights.visual ?? 0) * visualScore,
      });
    }
  
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, q.limit ?? 5);
  });
