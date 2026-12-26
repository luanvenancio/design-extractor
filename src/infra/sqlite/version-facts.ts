import { Effect } from "effect";
import type { DatabaseError } from "@core/errors/domain";
import { query } from "@infra/sqlite/query";
import { VISUAL_EMBEDDING_PRODUCER } from "@infra/search/producers";
import type { Database } from "bun:sqlite";
import type { CaptureStatus, ColorPalettePayload, SignalsPayload } from "@core/domain/capture";
import { judge, readingOf, type VersionFacts, type Verdict } from "@core/logic/considerable-change";

type Row = { id: string; captured_at: number; content_hash: string; status: CaptureStatus };

const latestPayload = <T>(db: Database, id: string, kind: string): T | null => {
  const row = db
    .query(`SELECT payload_json FROM enrichments WHERE capture_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 1`)
    .get(id, kind) as { payload_json: string } | null;
  return row ? (JSON.parse(row.payload_json) as T) : null;
};

/** What the "is it different enough" rule needs to know about a stored capture. */
const factsOf = (db: Database, row: Row): VersionFacts => {
  const signals = latestPayload<SignalsPayload>(db, row.id, "signals");
  const palette = latestPayload<ColorPalettePayload>(db, row.id, "color_palette");
  // vectors of different models are not comparable: one from an earlier model says nothing here
  const embedding = db
    .query(`SELECT payload_json FROM enrichments WHERE capture_id = ? AND kind = 'visual_embedding' AND producer = ? AND producer_version = ?`)
    .get(row.id, VISUAL_EMBEDDING_PRODUCER.producer, VISUAL_EMBEDDING_PRODUCER.version) as { payload_json: string } | null;
  return {
    contentHash: row.content_hash,
    status: row.status,
    pageType: signals?.pageType ?? null,
    reading: readingOf(signals),
    headingFont: signals?.headingFont.family ?? null,
    bodyFont: signals?.bodyFont.family ?? null,
    pageHeight: signals?.pageHeight ?? null,
    contentWidth: signals?.mainContentWidth ?? null,
    palette: palette?.colors ?? [],
    embedding: embedding ? (JSON.parse(embedding.payload_json) as { vector: number[] }).vector : null,
  };
};

/** The newest stored capture of an address, with its facts; null when the address is new. */
export const newestVersion = (db: Database, url: string): Effect.Effect<{ id: string; capturedAt: number; facts: VersionFacts } | null, DatabaseError> =>
  query("versions.newestVersion", (): { id: string; capturedAt: number; facts: VersionFacts } | null => {
    const row = db
      .query(`SELECT id, captured_at, content_hash, status FROM captures WHERE url = ? ORDER BY captured_at DESC, rowid DESC LIMIT 1`)
      .get(url) as Row | null;
    return row ? { id: row.id, capturedAt: row.captured_at, facts: factsOf(db, row) } : null;
  });

export interface Prunable {
  readonly id: string;
  readonly url: string;
  readonly capturedAt: number;
  /** The newer version that replaces it, which it does not differ from considerably. */
  readonly keptInstead: string;
}

/** Versions that would not have been saved under the rule: of each run of near-identical versions, only the newest stays. */
export const prunableVersions = (db: Database): Effect.Effect<{ prunable: Prunable[]; verdicts: Map<string, Verdict> }, DatabaseError> =>
  query("versions.prunableVersions", (): { prunable: Prunable[]; verdicts: Map<string, Verdict> } => {
    const rows = db.query(`SELECT id, url, captured_at, content_hash, status FROM captures ORDER BY url, captured_at, rowid`).all() as (Row & { url: string })[];
    const prunable: Prunable[] = [];
    const verdicts = new Map<string, Verdict>();
    for (let i = 0; i + 1 < rows.length; i++) {
      const [older, newer] = [rows[i]!, rows[i + 1]!];
      if (older.url !== newer.url) continue;
      const verdict = judge(factsOf(db, older), factsOf(db, newer));
      verdicts.set(older.id, verdict);
      if (!verdict.considerable) prunable.push({ id: older.id, url: older.url, capturedAt: older.captured_at, keptInstead: newer.id });
    }
    return { prunable, verdicts };
  });
