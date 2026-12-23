/**
 * Physical layout, matching specs/nucleo-do-produto/01-schema.md exactly.
 *
 * Three tiers, on purpose:
 *  1. Source of truth (never regenerated): captures.
 *  2. Derived, versioned, additive (safe to wipe and rebuild): enrichments.
 *  3. Search index (derived from #2, fully disposable): search_fts,
 *     search_vectors, search_facets.
 *  Annotations sit beside #1, never touched by anything that regenerates #2/#3.
 */
export const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS captures (
  id               TEXT PRIMARY KEY,
  url              TEXT NOT NULL,
  url_raw          TEXT NOT NULL,
  content_hash     TEXT NOT NULL,
  captured_at      INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('complete', 'partial', 'blocked')),
  degraded_reasons TEXT NOT NULL DEFAULT '[]',
  screenshot_asset TEXT NOT NULL,
  video_asset      TEXT,
  dom_asset        TEXT NOT NULL,
  regions_json     TEXT NOT NULL DEFAULT '[]',
  screenshot_width  INTEGER NOT NULL DEFAULT 0,
  screenshot_height INTEGER NOT NULL DEFAULT 0,
  capture_scale     INTEGER NOT NULL DEFAULT 1,
  duration_ms       INTEGER,
  http_status       INTEGER
);

CREATE INDEX IF NOT EXISTS idx_captures_url ON captures (url, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_captures_content_hash ON captures (url, content_hash);

-- An attempt that produced no capture. Never mixed into captures: that table
-- holds only originals. Kept so a failure survives a reload and can be retried.
CREATE TABLE IF NOT EXISTS capture_failures (
  id           TEXT PRIMARY KEY,
  url          TEXT NOT NULL,
  url_raw      TEXT NOT NULL,
  attempted_at INTEGER NOT NULL,
  duration_ms  INTEGER NOT NULL,
  error_type   TEXT NOT NULL,
  cause        TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 1
);

-- Jobs the in-process queue has accepted and not finished. A row still here
-- at startup means the server stopped mid-capture; it becomes a failure.
CREATE TABLE IF NOT EXISTS capture_jobs (
  id         TEXT PRIMARY KEY,
  url        TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  state      TEXT NOT NULL DEFAULT 'queued',
  attempts   INTEGER NOT NULL DEFAULT 0,
  site       TEXT NOT NULL DEFAULT '',
  url_key    TEXT NOT NULL DEFAULT ''
);

-- The sets a job's page is to join when it is saved. Cleared with the finished job rows.
CREATE TABLE IF NOT EXISTS job_sets (job_id TEXT NOT NULL, set_id TEXT NOT NULL, PRIMARY KEY (job_id, set_id));

CREATE TABLE IF NOT EXISTS queue_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS enrichments (
  capture_id       TEXT NOT NULL REFERENCES captures (id),
  kind             TEXT NOT NULL,
  producer         TEXT NOT NULL,
  producer_version TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  payload_json     TEXT NOT NULL,
  PRIMARY KEY (capture_id, kind, producer, producer_version)
);

CREATE INDEX IF NOT EXISTS idx_enrichments_capture ON enrichments (capture_id, kind);

CREATE TABLE IF NOT EXISTS annotations (
  capture_id TEXT NOT NULL REFERENCES captures (id),
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (capture_id, key)
);

-- The menu links read on the last visit to a capture's page. No row: never read.
CREATE TABLE IF NOT EXISTS site_links (
  capture_id TEXT PRIMARY KEY,
  links_json TEXT NOT NULL,
  found_at   INTEGER NOT NULL
);

-- Addresses that were asked for and led to a page already saved, unchanged: nothing else records them.
CREATE TABLE IF NOT EXISTS seen_addresses (
  url        TEXT PRIMARY KEY,
  capture_id TEXT NOT NULL
);

-- Sets: named groups of saved pages, the user's own. A page is held by its address, so capturing it again keeps it in.
CREATE TABLE IF NOT EXISTS sets (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, archived_at INTEGER);
CREATE TABLE IF NOT EXISTS set_pages (set_id TEXT NOT NULL, url TEXT NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY (set_id, url));

-- Everything below this line is a disposable index. Dropping and
-- rebuilding these four objects from "enrichments" must always be safe.

CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5 (
  capture_id UNINDEXED,
  title,
  description,
  tags,
  annotations_text,
  address,
  fonts,
  facets,
  seo,
  body
);

CREATE TABLE IF NOT EXISTS search_vectors (
  capture_id TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('text', 'visual')),
  producer   TEXT NOT NULL,
  vector_json TEXT NOT NULL,
  PRIMARY KEY (capture_id, kind)
);

CREATE TABLE IF NOT EXISTS search_facets (
  capture_id            TEXT PRIMARY KEY,
  dominant_color_bucket TEXT,
  page_type             TEXT,
  density_bucket        TEXT,
  typography_ratio      REAL,
  heading_font          TEXT,
  body_font             TEXT,
  font_style            TEXT,
  updated_at            INTEGER NOT NULL
);

-- Palette colours as hue/saturation/lightness, so "purple" or "#3b82f6" can be matched without opening a blob.
CREATE TABLE IF NOT EXISTS search_colors (
  capture_id TEXT NOT NULL,
  hex        TEXT NOT NULL,
  share      REAL NOT NULL,
  hue        REAL NOT NULL,
  sat        REAL NOT NULL,
  light      REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_search_colors_capture ON search_colors (capture_id);
CREATE INDEX IF NOT EXISTS idx_facets_color ON search_facets (dominant_color_bucket);
CREATE INDEX IF NOT EXISTS idx_facets_page_type ON search_facets (page_type);
CREATE INDEX IF NOT EXISTS idx_facets_density ON search_facets (density_bucket);
`;

/** Columns added after the first release. Applied to databases created before them. */
export const ADDED_COLUMNS = [
  { table: "captures", column: "screenshot_width", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "captures", column: "screenshot_height", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "captures", column: "capture_scale", ddl: "INTEGER NOT NULL DEFAULT 1" },
  { table: "captures", column: "duration_ms", ddl: "INTEGER" },
  { table: "captures", column: "http_status", ddl: "INTEGER" },
  { table: "search_facets", column: "heading_font", ddl: "TEXT" },
  { table: "search_facets", column: "body_font", ddl: "TEXT" },
  { table: "search_facets", column: "font_style", ddl: "TEXT" },
  { table: "capture_jobs", column: "state", ddl: "TEXT NOT NULL DEFAULT 'queued'" },
  { table: "capture_jobs", column: "attempts", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { table: "capture_jobs", column: "site", ddl: "TEXT NOT NULL DEFAULT ''" },
  { table: "capture_jobs", column: "url_key", ddl: "TEXT NOT NULL DEFAULT ''" },
] as const;

/**
 * search_fts gained columns after the first release. A virtual table cannot be altered, but it is
 * disposable: when this column is missing the table is dropped, recreated and re-indexed.
 */
export const FTS_MARKER_COLUMN = "body";
/** Likewise for search_facets: when this column is missing it is added and the index re-derived. */
export const FACETS_MARKER_COLUMN = "font_style";

export const DISPOSABLE_INDEX_TABLES = ["search_fts", "search_vectors", "search_facets", "search_colors"] as const;

export const wipeDisposableIndexes = (db: { run: (sql: string) => unknown }): void => {
  for (const table of DISPOSABLE_INDEX_TABLES) {
    db.run(`DELETE FROM ${table}`);
  }
};
