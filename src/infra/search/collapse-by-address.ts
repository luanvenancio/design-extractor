import { Effect } from "effect";
import type { DatabaseError } from "@core/errors/domain";
import { query } from "@infra/sqlite/query";
import type { Database } from "bun:sqlite";

export interface AddressHit {
  readonly id: string;
  readonly kind: "capture" | "failure";
  readonly score: number | null;
}

export type CollapsedHit<T extends AddressHit> = T & {
  /** Every version stored for this address (captures only). */
  readonly versions?: number;
  /** How many of those versions matched the search. */
  readonly matched?: number;
};

/**
 * Search looks at every version of an address, but several near-identical versions of one
 * site would fill the results. Hits arrive best first, so the first hit of an address is
 * its best version: it stays, in its place; the others are folded into it and counted.
 * Failures and captures without an address pass through untouched.
 */
const collapse = <T extends AddressHit>(db: Database, hits: readonly T[]): CollapsedHit<T>[] => {
  const ids = hits.filter((h) => h.kind === "capture").map((h) => h.id);
  if (!ids.length) return hits.slice();

  const urlOf = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db.query(`SELECT id, url FROM captures WHERE id IN (${chunk.map(() => "?").join(",")})`).all(...chunk) as { id: string; url: string }[];
    for (const r of rows) urlOf.set(r.id, r.url);
  }
  const stored = new Map(
    (db.query("SELECT url, COUNT(*) AS n FROM captures GROUP BY url").all() as { url: string; n: number }[]).map((r) => [r.url, r.n]),
  );

  const matched = new Map<string, number>();
  for (const id of ids) {
    const url = urlOf.get(id);
    if (url) matched.set(url, (matched.get(url) ?? 0) + 1);
  }

  const seen = new Set<string>();
  const out: CollapsedHit<T>[] = [];
  for (const hit of hits) {
    const url = hit.kind === "capture" ? urlOf.get(hit.id) : undefined;
    if (!url) {
      out.push(hit);
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ ...hit, versions: stored.get(url) ?? 1, matched: matched.get(url) ?? 1 });
  }
  return out;
};

export const collapseByAddress = <T extends AddressHit>(db: Database, hits: readonly T[]): Effect.Effect<CollapsedHit<T>[], DatabaseError> =>
  query("search.collapse", () => collapse(db, hits));
