import { Effect } from "effect";
import type { DatabaseError } from "@core/errors/domain";
import { query } from "@infra/sqlite/query";
import type { Database } from "bun:sqlite";
import { randomUUID } from "crypto";
import type { CaptureFailure } from "@core/domain/capture";

type Row = {
  id: string;
  url: string;
  url_raw: string;
  attempted_at: number;
  duration_ms: number;
  error_type: string;
  cause: string;
  attempts: number;
};

const toFailure = (r: Row): CaptureFailure => ({
  id: r.id,
  url: r.url,
  urlRaw: r.url_raw,
  attemptedAt: r.attempted_at,
  durationMs: r.duration_ms,
  errorType: r.error_type,
  cause: r.cause,
  attempts: r.attempts,
});

export interface FailureRepository {
  readonly save: (f: Omit<CaptureFailure, "id"> & { id?: string }) => Effect.Effect<CaptureFailure, DatabaseError>;
  readonly list: () => Effect.Effect<CaptureFailure[], DatabaseError>;
  readonly get: (id: string) => Effect.Effect<CaptureFailure | null, DatabaseError>;
  readonly remove: (id: string) => Effect.Effect<boolean, DatabaseError>;
}

export const createFailureRepository = (db: Database): FailureRepository => ({
  save: (f) =>
    query("failures.save", () => {
      const failure: CaptureFailure = { ...f, id: f.id ?? randomUUID() };
      db.run(
        `INSERT INTO capture_failures (id, url, url_raw, attempted_at, duration_ms, error_type, cause, attempts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [failure.id, failure.url, failure.urlRaw, failure.attemptedAt, failure.durationMs, failure.errorType, failure.cause, failure.attempts],
      );
      return failure;
    }),
  list: () =>
    query("failures.list", () => (db.query(`SELECT * FROM capture_failures ORDER BY attempted_at DESC`).all() as Row[]).map(toFailure)),
  get: (id) =>
    query("failures.get", () => {
      const row = db.query(`SELECT * FROM capture_failures WHERE id = ?`).get(id) as Row | null;
      return row ? toFailure(row) : null;
    }),
  remove: (id) => query("failures.remove", () => db.run(`DELETE FROM capture_failures WHERE id = ?`, [id]).changes > 0),
});
