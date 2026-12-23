import { Effect } from "effect";
import { Database } from "bun:sqlite";
import { ADDED_COLUMNS, FACETS_MARKER_COLUMN, FTS_MARKER_COLUMN, SCHEMA_SQL } from "./schema";
import { rebuildSearchIndex } from "@infra/search/reprocess";

export const openDatabase = (location: string): Database => {
  const db = new Database(location);
  // another process (reprocess, a backup) may be writing: wait for it rather than fail at once
  db.run("PRAGMA busy_timeout = 5000");
  // an index table from an older release lacks columns: drop it so SCHEMA_SQL recreates it, then re-index below
  const ftsColumns = (db.query("PRAGMA table_info(search_fts)").all() as { name: string }[]).map((c) => c.name);
  const facetColumns = (db.query("PRAGMA table_info(search_facets)").all() as { name: string }[]).map((c) => c.name);
  const staleIndex =
    (ftsColumns.length > 0 && !ftsColumns.includes(FTS_MARKER_COLUMN)) ||
    (facetColumns.length > 0 && !facetColumns.includes(FACETS_MARKER_COLUMN));
  if (ftsColumns.length > 0 && !ftsColumns.includes(FTS_MARKER_COLUMN)) db.run("DROP TABLE search_fts");
  db.exec(SCHEMA_SQL);
  // CREATE TABLE IF NOT EXISTS leaves an older table as it was, so columns added later are added here.
  for (const { table, column, ddl } of ADDED_COLUMNS) {
    const have = (db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
    if (!have) db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
  if (staleIndex) Effect.runSync(rebuildSearchIndex(db));
  return db;
};
