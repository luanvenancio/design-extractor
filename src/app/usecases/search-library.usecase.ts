import { Context, Effect } from "effect";
import type { DatabaseError } from "@core/errors/domain";
import { query } from "@infra/sqlite/query";
import type { Database } from "bun:sqlite";
import { STATUS_FILTERS, type PageType, type StatusFilter } from "@core/domain/capture";
import { toFtsQuery } from "@core/logic/search-query";
import { fontWords } from "@infra/search/index-words";
import { collapseByAddress } from "@infra/search/collapse-by-address";
import { facetCandidates, hybridSearch, similarAddresses } from "@infra/search/hybrid-search";
import { interpretQuery, knownFontWords, type InterpretedQuery } from "@infra/search/interpret-query";
import { matchPalette } from "@infra/search/palette-match";
import { captureStatuses, filterCaptureIds } from "@infra/sqlite/library-queries";
import type { FailureRepository } from "@infra/sqlite/failure-repository";

export { STATUS_FILTERS, type StatusFilter };

export interface SearchHit {
  readonly id: string;
  readonly kind: "capture" | "failure";
  /** Null for a filter on its own: those are not ranked. */
  readonly score: number | null;
  /** Captures only: every version stored for this address, and how many of them matched. */
  readonly versions?: number;
  readonly matched?: number;
}

export interface SearchInput {
  readonly q: string;
  readonly type?: PageType | undefined;
  readonly status?: StatusFilter | undefined;
  readonly limit: number;
}

export interface SearchOutcome {
  readonly hits: SearchHit[];
  /** What the words were turned into; null when there were no words. */
  readonly interpreted: InterpretedQuery | null;
}

type Deps = {
  readonly db: Database;
  readonly failures: FailureRepository;
  /** The query as a vector, or null when the model is not available (search then uses words only). */
  readonly embed: (text: string) => Effect.Effect<readonly number[] | null>;
  /** A capture matched only by meaning must be at least this similar to count as a match. */
  readonly minVectorScore: number;
  /** The query as a vector in the image model's space, or null when that model is not available. */
  readonly embedVisual?: (text: string) => Effect.Effect<readonly number[] | null>;
  /** A screenshot must be at least this similar (cosine) to the words to count as a match by look. */
  readonly minVisualScore?: number;
};

const RANKED_POOL = 100;

/** Captures whose note holds every word searched for: the user's own words outrank any guess from the page. */
const noteMatches = (db: Database, q: string) =>
  query("search.notes", (): Set<string> => {
    const words = toFtsQuery(q)?.replaceAll(" OR ", " AND ");
    if (!words) return new Set();
    const rows = db.query("SELECT capture_id FROM search_fts WHERE search_fts MATCH ?").all(`annotations_text : (${words})`) as { capture_id: string }[];
    return new Set(rows.map((r) => r.capture_id));
  });

/**
 * Cosine floors for the image model (SigLIP, 10 Oct trial and 25 Oct check on 66 captures).
 * A sentence against a screenshot scores low even for a good match: the best matches sit at 0.08 to 0.12,
 * the median capture at 0.02 and the 90th percentile at 0.07, so 0.06 keeps the clear matches.
 * Two screenshots against each other score much higher (median 0.5), so "more like this" needs 0.6.
 */
export const MIN_VISUAL_SCORE = 0.06;
export const MIN_SIMILAR_SCORE = 0.6;
/** Besides the floor, a screenshot must be within this much of the best match: when nothing matches well, little shows. */
export const VISUAL_MARGIN = 0.04;
/** What each filter word that agrees with a capture adds to its score when other words are searched too. */
const FACET_BOOST = 0.15;

/** How many of the given facet filters each capture satisfies (1 per match). */
const facetScores = (db: Database, facets: { dominantColorBucket?: string; pageType?: string; fontStyle?: string }) =>
  Effect.gen(function* () {
    const scores = new Map<string, number>();
    for (const one of [
      facets.dominantColorBucket ? { dominantColorBucket: facets.dominantColorBucket } : null,
      facets.pageType ? { pageType: facets.pageType } : null,
      facets.fontStyle ? { fontStyle: facets.fontStyle } : null,
    ]) {
      if (!one) continue;
      for (const id of (yield* facetCandidates(db, one)) ?? []) scores.set(id, (scores.get(id) ?? 0) + 1);
    }
    return scores;
  });

const idsWhere = (db: Database, sql: string) =>
  query("search.ids", () => new Set((db.query(sql).all() as { capture_id: string }[]).map((r) => r.capture_id)));

/** Captures that use every named font, in either the heading or the body font. */
const fontsUsed = (db: Database, fonts: readonly (readonly string[])[]): Set<string> => {
  const rows = db.query("SELECT capture_id, heading_font, body_font FROM search_facets").all() as {
    capture_id: string;
    heading_font: string | null;
    body_font: string | null;
  }[];
  const uses = (family: string | null, wanted: readonly string[]) => {
    if (!family) return false;
    const have = fontWords(family);
    return wanted.every((w) => have.includes(w));
  };
  return new Set(
    rows
      .filter((r) => fonts.every((f) => uses(r.heading_font, f) || uses(r.body_font, f)))
      .map((r) => r.capture_id),
  );
};

const fontMatches = (db: Database, fonts: readonly (readonly string[])[]) => query("search.fonts", () => fontsUsed(db, fonts));

const interpretNow = (db: Database, q: string): InterpretedQuery => {
  const families = (db.query("SELECT heading_font AS f FROM search_facets UNION SELECT body_font FROM search_facets").all() as {
    f: string | null;
  }[])
    .map((r) => r.f)
    .filter((f): f is string => !!f);
  const addressStart = db.query(`SELECT 1 FROM search_fts WHERE search_fts MATCH ? LIMIT 1`);
  return interpretQuery(q, {
    knownFonts: knownFontWords(families),
    isSiteWord: (w) => /^[a-z0-9]+$/.test(w) && addressStart.get(`address : "${w}"`) !== null,
  });
};

const interpretFor = (db: Database, q: string) => query("search.interpret", () => interpretNow(db, q));

/**
 * Words search by text and meaning together; a filter on its own is answered
 * from the database with no model. Filters (page type, status) always apply.
 *
 * The words are first read by interpretQuery: "dark", "serif", "docs", a colour or a font
 * name become filters, and only the rest is searched as text. Block pages are left out of
 * word search unless the status filter asks for them (or the words say "blocked").
 * Every version of an address is searched, but the hits are folded to one per address, the best
 * version (see collapseByAddress), so near-identical versions do not fill the results.
 */
const searchEveryVersion =
  (deps: Deps) =>
  (input: SearchInput): Effect.Effect<SearchOutcome, DatabaseError> =>
  Effect.gen(function* () {
    const { db } = deps;
    const q = input.q.trim();

    // failures have no page type, so only a status filter of "failed" (or none, with no text) reaches them
    const failureHits =
      input.type || (input.status && input.status !== "failed")
        ? Effect.succeed<SearchHit[]>([])
        : Effect.map(deps.failures.list(), (all) => all.map((f): SearchHit => ({ id: f.id, kind: "failure", score: null })));

    if (!q) {
      if (input.status === "failed") return { hits: yield* failureHits, interpreted: null };
      const ids = yield* filterCaptureIds(db, { type: input.type, status: input.status });
      return { hits: ids.map((id): SearchHit => ({ id, kind: "capture", score: null })), interpreted: null };
    }

    // a search with words never returns failures: there is nothing about them to match
    if (input.status === "failed") return { hits: [], interpreted: null };

    const interpreted = yield* interpretFor(db, q);
    const status = input.status ?? (interpreted.includeBlocked ? "blocked" : undefined);
    const type = input.type ?? interpreted.pageType;
    const exclude = status === "blocked" ? new Set<string>() : yield* idsWhere(db, "SELECT id AS capture_id FROM captures WHERE status = 'blocked'");

    // filters the facets table cannot answer on its own: palette colours and font names
    const colorScores = interpreted.colors.length ? yield* matchPalette(db, interpreted.colors) : null;
    let restrictTo: Set<string> | undefined;
    const narrow = (ids: Set<string>) => {
      restrictTo = restrictTo ? new Set([...restrictTo].filter((id) => ids.has(id))) : ids;
    };
    if (colorScores) narrow(new Set(colorScores.keys()));
    if (interpreted.fonts.length) narrow(yield* fontMatches(db, interpreted.fonts));

    const facets = {
      ...(interpreted.bucket ? { dominantColorBucket: interpreted.bucket } : {}),
      ...(type ? { pageType: type } : {}),
      ...(interpreted.fontStyle ? { fontStyle: interpreted.fontStyle } : {}),
    };

    // nothing left to search as text: the filters are the answer, newest first (or by how much of the colour a page has)
    if (!interpreted.text) {
      const facetIds = Object.keys(facets).length ? yield* facetCandidates(db, facets) : null;
      const ranked = (yield* filterCaptureIds(db, { type, status }))
        .filter((id) => !exclude.has(id) && (!facetIds || facetIds.has(id)) && (!restrictTo || restrictTo.has(id)));
      if (colorScores) ranked.sort((a, b) => (colorScores.get(b) ?? 0) - (colorScores.get(a) ?? 0));
      return {
        hits: ranked.slice(0, input.limit).map((id) => ({ id, kind: "capture" as const, score: colorScores ? +(colorScores.get(id) ?? 0).toFixed(4) : null })),
        interpreted,
      };
    }

    const text = toFtsQuery(interpreted.text);
    // the meaning of the whole sentence, filters included: "dark minimalist saas" describes a look
    const vector = yield* deps.embed(q);
    const visualVector = deps.embedVisual ? yield* deps.embedVisual(q) : null;
    const found = yield* hybridSearch(db, {
      ...(text ? { text } : {}),
      ...(vector ? { embedding: { vector, kind: "text" as const } } : {}),
      ...(visualVector ? { visual: { vector: visualVector, floor: deps.minVisualScore ?? 0, margin: VISUAL_MARGIN } } : {}),
      // a page type given as a filter by the caller stays hard; the ones read from the words only lift
      ...(input.type ? { facets: { pageType: input.type } } : {}),
      ...(restrictTo ? { restrictTo } : {}),
      exclude,
      limit: RANKED_POOL,
    });

    // with other words in the query, a filter word (dark, saas, serif) lifts the captures that agree with it instead of
    // removing the rest: page types are noisy, and a hard filter hid good matches in the 25 Oct check
    const agree = (id: string): number =>
      Object.keys(facets).length === 0 ? 0 : FACET_BOOST * (facetAgreement.get(id) ?? 0);
    const facetAgreement = yield* facetScores(db, facets);
    found.forEach((r, i) => (found[i] = { ...r, score: r.score + agree(r.captureId) }));
    const noted = yield* noteMatches(db, q);
    found.sort((a, b) => Number(noted.has(b.captureId)) - Number(noted.has(a.captureId)) || b.score - a.score);

    const statuses = yield* captureStatuses(db, found.map((r) => r.captureId));
    const hits = found
      .filter((r) => r.textScore > 0 || r.vectorScore >= deps.minVectorScore || r.visualScore > 0)
      .filter((r) => !status || statuses.get(r.captureId) === status)
      .slice(0, input.limit)
      .map((r) => ({ id: r.captureId, kind: "capture" as const, score: +r.score.toFixed(4) }));
    return { hits, interpreted };
  });

const ALL_HITS = 100_000;

export const makeSearchLibrary = (deps: Deps) => {
  const search = searchEveryVersion(deps);
  return (input: SearchInput): Effect.Effect<SearchOutcome, DatabaseError> =>
    Effect.gen(function* () {
      const outcome = yield* search({ ...input, limit: ALL_HITS });
      const collapsed = yield* collapseByAddress(deps.db, outcome.hits);
      return { ...outcome, hits: collapsed.slice(0, input.limit) };
    });
};

export type SimilarHit = ReturnType<typeof similarAddresses> extends Effect.Effect<(infer Hit)[], unknown> ? Hit : never;

/** Search as the rest of the program sees it: by words, and "more like this". */
export const makeSearch = (deps: Deps) => ({
  search: makeSearchLibrary(deps),
  /** Addresses whose screenshot looks closest to this capture's; null when there is no such capture. */
  similar: (id: string, limit: number): Effect.Effect<SimilarHit[] | null, DatabaseError> =>
    Effect.gen(function* () {
      const found = yield* query("captures.exists", () => deps.db.query("SELECT 1 FROM captures WHERE id = ?").get(id));
      return found ? yield* similarAddresses(deps.db, id, { limit, floor: MIN_SIMILAR_SCORE }) : null;
    }),
});

export class Search extends Context.Service<Search, ReturnType<typeof makeSearch>>()("design-extractor/Search") {}
