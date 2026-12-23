import type { Database } from "bun:sqlite";
import { normalizeUrl } from "@core/logic/url";
import { query } from "./query";

export type SetRecord = { id: string; name: string; urls: string[]; createdAt: number; archived: boolean };

type Row = { id: string; name: string; createdAt: number; archivedAt: number | null };
const COLUMNS = "id, name, created_at AS createdAt, archived_at AS archivedAt";

const record = (db: Database, { id, name, createdAt, archivedAt }: Row): SetRecord => ({
  id,
  name,
  urls: (db.query(`SELECT url FROM set_pages WHERE set_id = ? ORDER BY added_at, rowid`).all(id) as { url: string }[]).map((r) => r.url),
  createdAt,
  archived: archivedAt !== null,
});

const read = (db: Database, id: string): SetRecord | null => {
  const row = db.query(`SELECT ${COLUMNS} FROM sets WHERE id = ?`).get(id) as Row | null;
  return row && record(db, row);
};

/** An address already in the set keeps its place. Text that is no address is left out. */
const insertPages = (db: Database, id: string, urls: readonly string[]) => {
  const insert = db.query(`INSERT OR IGNORE INTO set_pages (set_id, url, added_at) VALUES (?, ?, ?)`);
  for (const raw of urls) {
    const url = normalizeUrl(raw);
    if (url) insert.run(id, url, Date.now());
  }
};

/** Oldest first. */
export const listSets = (db: Database) =>
  query("sets.list", () => (db.query(`SELECT ${COLUMNS} FROM sets ORDER BY created_at, rowid`).all() as Row[]).map((row) => record(db, row)));

/** An id that is already stored returns that set as it is. */
export const createSet = (db: Database, input: { id?: string; name: string; urls?: readonly string[]; createdAt?: number }) =>
  query("sets.create", () => {
    const id = input.id ?? crypto.randomUUID();
    db.transaction(() => {
      const { changes } = db.run(`INSERT OR IGNORE INTO sets (id, name, created_at) VALUES (?, ?, ?)`, [id, input.name, input.createdAt ?? Date.now()]);
      if (changes) insertPages(db, id, input.urls ?? []);
    })();
    return read(db, id)!;
  });

export const updateSet = (db: Database, id: string, patch: { name?: string | undefined; archived?: boolean | undefined }) =>
  query("sets.update", () => {
    if (patch.name !== undefined) db.run(`UPDATE sets SET name = ? WHERE id = ?`, [patch.name, id]);
    if (patch.archived !== undefined)
      db.run(`UPDATE sets SET archived_at = CASE WHEN ? THEN COALESCE(archived_at, ?) END WHERE id = ?`, [patch.archived, Date.now(), id]);
    return read(db, id);
  });

export const deleteSet = (db: Database, id: string) =>
  query("sets.delete", () =>
    db.transaction(() => {
      db.run(`DELETE FROM set_pages WHERE set_id = ?`, [id]);
      return db.run(`DELETE FROM sets WHERE id = ?`, [id]).changes > 0;
    })(),
  );

/** Adds and removes in one step, so a change made elsewhere is never overwritten. */
export const changeSetPages = (db: Database, id: string, change: { add?: readonly string[]; remove?: readonly string[] }) =>
  query("sets.pages", () =>
    db.transaction(() => {
      if (!read(db, id)) return null;
      insertPages(db, id, change.add ?? []);
      for (const raw of change.remove ?? []) db.run(`DELETE FROM set_pages WHERE set_id = ? AND url = ?`, [id, normalizeUrl(raw) ?? raw]);
      return read(db, id);
    })(),
  );
