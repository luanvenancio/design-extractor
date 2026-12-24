import { RETIRED_TAGGER } from "@core/domain/capture";
import { Effect } from "effect";
import type { DatabaseError } from "@core/errors/domain";
import { query } from "@infra/sqlite/query";
import type { Database } from "bun:sqlite";
import type { Look } from "@core/logic/look";
import type { CaptureFailure, CaptureStatus, ColorPalettePayload, PageType, SignalsPayload } from "@core/domain/capture";
import { failureText, reasonText } from "@core/logic/reasons";
import { siteKey } from "@core/logic/site";
import { pageCandidates } from "@core/logic/site-pages";
import { normalizeUrl } from "@core/logic/url";
import { readLinks } from "./site-links";

/** One capture as the canvas needs it: enough to place and label a card, no pixels. */
export interface CanvasCapture {
  readonly kind: "capture";
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly capturedAt: number;
  readonly status: CaptureStatus;
  readonly pageType: PageType | null;
  /** Pixel size of the stored screenshot and its device scale; the ratio sizes the card before its picture arrives. */
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  /** How many captures this address has, this one included. */
  readonly versions: number;
  /** What the pages of one site are grouped by. */
  readonly site: string;
  /** How many addresses of the site are stored, this one included. */
  readonly pages: number;
  /** When this address was captured for the first time. */
  readonly firstCapturedAt: number;
  /** Set on a capture that is not the newest of its address: only the search brings these to the canvas. */
  readonly older?: true;
}

export interface CanvasFailure {
  readonly kind: "failure";
  readonly id: string;
  readonly url: string;
  readonly site: string;
  readonly attemptedAt: number;
  readonly errorType: string;
  readonly reason: string;
}

export interface CaptureDetail {
  readonly id: string;
  readonly url: string;
  readonly urlRaw: string;
  readonly title: string;
  readonly seoDescription: string | null;
  readonly capturedAt: number;
  readonly durationMs: number | null;
  readonly httpStatus: number | null;
  readonly status: CaptureStatus;
  readonly reasons: readonly { readonly code: string; readonly text: string }[];
  readonly pageType: PageType | null;
  readonly screenshot: { readonly width: number; readonly height: number; readonly scale: number };
  readonly signals: SignalsPayload | null;
  readonly palette: ColorPalettePayload | null;
  readonly tags: readonly string[];
  readonly description: string | null;
  /** The user's own words on why this site is kept; shared by every version of the address. */
  readonly note: string;
  /** How the page is shaped; null on captures made before it was measured. */
  readonly look: Look | null;
  /** The page's parts, one after another, in CSS pixels; empty on captures made before they were read. */
  readonly sections: readonly { readonly top: number; readonly height: number; readonly kind: string | null; readonly text: string }[];
  readonly hasVideo: boolean;
}

type CaptureRow = {
  id: string;
  url: string;
  url_raw: string;
  captured_at: number;
  status: CaptureStatus;
  degraded_reasons: string;
  screenshot_asset: string;
  video_asset?: string | null;
  screenshot_width: number;
  screenshot_height: number;
  capture_scale: number;
  duration_ms: number | null;
  http_status: number | null;
  signals_json: string | null;
  versions?: number;
  latest_id?: string;
  first_captured_at?: number;
  content_hash?: string;
};

const LATEST_SIGNALS = `(SELECT payload_json FROM enrichments e WHERE e.capture_id = c.id AND e.kind = 'signals' ORDER BY e.created_at DESC LIMIT 1)`;

const parse = <T>(json: string | null): T | null => (json ? (JSON.parse(json) as T) : null);

const toCanvasCapture = (row: CaptureRow, pages: ReadonlyMap<string, number>): CanvasCapture => {
  const site = siteKey(row.url);
  const signals = parse<SignalsPayload>(row.signals_json);
  return {
    kind: "capture",
    id: row.id,
    url: row.url,
    title: signals?.title ?? "",
    capturedAt: row.captured_at,
    status: row.status,
    pageType: signals?.pageType ?? null,
    width: row.screenshot_width,
    height: row.screenshot_height,
    scale: row.capture_scale,
    versions: row.versions ?? 1,
    site,
    pages: pages.get(site) ?? 1,
    firstCapturedAt: row.first_captured_at ?? row.captured_at,
    ...(row.latest_id && row.latest_id !== row.id ? { older: true as const } : {}),
  };
};

const toCanvasFailure = (f: CaptureFailure): CanvasFailure => ({
  kind: "failure",
  id: f.id,
  url: f.urlRaw,
  site: siteKey(f.url),
  attemptedAt: f.attemptedAt,
  errorType: f.errorType,
  reason: failureText(f.errorType, f.cause),
});

/** Versions of one address, and the newest of them: the canvas shows one card per address. */
const VERSIONS = `(SELECT COUNT(*) FROM captures x WHERE x.url = c.url)`;
const NEWEST = `(SELECT x.id FROM captures x WHERE x.url = c.url ORDER BY x.captured_at DESC, x.rowid DESC LIMIT 1)`;

const FIRST_CAPTURED = `(SELECT MIN(x.captured_at) FROM captures x WHERE x.url = c.url)`;

/** How many addresses each site has stored. */
const pagesBySite = (db: Database): ReadonlyMap<string, number> => {
  const pages = new Map<string, number>();
  for (const { url } of db.query(`SELECT DISTINCT url FROM captures`).all() as { url: string }[]) {
    const site = siteKey(url);
    pages.set(site, (pages.get(site) ?? 0) + 1);
  }
  return pages;
};

/** A very high safety cap, for absurd cases only (a loop re-adding one address). Normal use never meets it. */
export const MAX_VERSIONS = 200;

export const versionCount = (db: Database, url: string): Effect.Effect<number, DatabaseError> =>
  query("captures.versionCount", (): number => (db.query(`SELECT COUNT(*) AS n FROM captures WHERE url = ?`).get(url) as { n: number }).n);

export interface ListOptions {
  /** Every version of every address, not just the newest of each. */
  readonly all?: boolean | undefined;
  /** Just these captures, whichever version they are. */
  readonly ids?: readonly string[] | undefined;
}

/** One card per address (the newest capture), newest first. Reads the database only; no blob is opened. */
/** Plain, for use inside a `query` that reads more than this. */
const canvasCaptures = (db: Database, { all, ids }: ListOptions = {}): CanvasCapture[] => {
  const where = ids ? `WHERE c.id IN (${ids.map(() => "?").join(",") || "NULL"})` : all ? "" : `WHERE c.id = ${NEWEST}`;
  const pages = pagesBySite(db);
  return (
    db
      .query(
        `SELECT c.id, c.url, c.url_raw, c.captured_at, c.status, c.degraded_reasons, c.screenshot_asset,
                c.screenshot_width, c.screenshot_height, c.capture_scale, c.duration_ms, c.http_status,
                ${LATEST_SIGNALS} AS signals_json, ${VERSIONS} AS versions, ${NEWEST} AS latest_id, ${FIRST_CAPTURED} AS first_captured_at
         FROM captures c ${where} ORDER BY c.captured_at DESC`,
      )
      .all(...(ids ?? [])) as CaptureRow[]
  ).map((row) => toCanvasCapture(row, pages));
};

export const listCaptures = (db: Database, options: ListOptions = {}): Effect.Effect<CanvasCapture[], DatabaseError> =>
  query("captures.listCaptures", () => canvasCaptures(db, options));

export interface SitePages {
  readonly links: "read" | "unread";
  readonly saved: readonly { readonly id: string; readonly url: string; readonly title: string }[];
  readonly candidates: ReturnType<typeof pageCandidates>;
}

/**
 * The other pages of the site capture `id` is on: the ones stored (newest capture of each address), and the ones its menu
 * links to that are neither stored nor among the `waiting` addresses. Null when there is no such capture.
 */
export const getSitePages = (db: Database, id: string, waiting: readonly string[]): Effect.Effect<SitePages | null, DatabaseError> =>
  query("captures.sitePages", (): SitePages | null => {
    const row = db.query(`SELECT url FROM captures WHERE id = ?`).get(id) as { url: string } | null;
    if (!row) return null;
    const site = siteKey(row.url);
    const saved = canvasCaptures(db)
      .filter((c) => c.site === site && c.url !== row.url)
      .map((c) => ({ id: c.id, url: c.url, title: c.title }));
    const links = readLinks(db, id);
    // an address is also taken by the one that was asked for, when the page answered from another
    const stored = db.query(`SELECT url, url_raw FROM captures`).all() as { url: string; url_raw: string }[];
    const seen = db.query(`SELECT url FROM seen_addresses`).all() as { url: string }[];
    const asked = [...stored.map((c) => c.url_raw), ...waiting].map((u) => normalizeUrl(u) ?? u);
    const taken = new Set([...[...stored, ...seen].map((c) => c.url), ...asked]);
    return { links: links ? "read" : "unread", saved, candidates: pageCandidates(row.url, links ?? [], taken) };
  });

// ---------- history of one address ----------

export interface VersionChanges {
  /** Same content hash as the version before: nothing changed. */
  readonly same: boolean;
  readonly palette: { readonly added: readonly string[]; readonly removed: readonly string[] };
  readonly fonts: readonly { readonly role: "Headings" | "Body"; readonly from: string | null; readonly to: string | null }[];
  readonly pageHeight: { readonly from: number; readonly to: number } | null;
  readonly contentWidth: { readonly from: number | null; readonly to: number | null } | null;
}

export interface HistoryVersion {
  readonly id: string;
  readonly capturedAt: number;
  readonly status: CaptureStatus;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly palette: readonly string[];
  readonly headingFont: string | null;
  readonly bodyFont: string | null;
  readonly pageHeight: number | null;
  readonly contentWidth: number | null;
  /** What differs from the version before it; null on the oldest. */
  readonly changes: VersionChanges | null;
}

export interface History {
  readonly url: string;
  readonly count: number;
  /** Newest first. */
  readonly versions: readonly HistoryVersion[];
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
/** Two palette colours are the same when nobody would tell them apart side by side. */
const near = (a: string, b: string) => {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2) < 28;
};

type Plain = Omit<HistoryVersion, "changes">;

export const diffVersions = (older: Plain | undefined, newer: Plain, sameHash: boolean): VersionChanges | null => {
  if (!older) return null;
  const fonts: VersionChanges["fonts"][number][] = [];
  if (older.headingFont !== newer.headingFont) fonts.push({ role: "Headings", from: older.headingFont, to: newer.headingFont });
  if (older.bodyFont !== newer.bodyFont) fonts.push({ role: "Body", from: older.bodyFont, to: newer.bodyFont });
  return {
    same: sameHash,
    palette: {
      added: newer.palette.filter((h) => !older.palette.some((o) => near(o, h))),
      removed: older.palette.filter((h) => !newer.palette.some((o) => near(o, h))),
    },
    fonts,
    pageHeight: older.pageHeight !== null && newer.pageHeight !== null && older.pageHeight !== newer.pageHeight ? { from: older.pageHeight, to: newer.pageHeight } : null,
    contentWidth: older.contentWidth !== newer.contentWidth ? { from: older.contentWidth, to: newer.contentWidth } : null,
  };
};

/** Every capture of the address that capture `id` belongs to, newest first, each with what changed since the one before. */
export const getHistory = (db: Database, id: string): Effect.Effect<History | null, DatabaseError> =>
  query("captures.getHistory", (): History | null => {
    const row = db.query(`SELECT url FROM captures WHERE id = ?`).get(id) as { url: string } | null;
    if (!row) return null;
    const rows = db
      .query(
        `SELECT c.id, c.url, c.captured_at, c.status, c.screenshot_width, c.screenshot_height, c.capture_scale, c.content_hash,
                ${LATEST_SIGNALS} AS signals_json,
                (SELECT payload_json FROM enrichments e WHERE e.capture_id = c.id AND e.kind = 'color_palette' ORDER BY e.created_at DESC LIMIT 1) AS palette_json
         FROM captures c WHERE c.url = ? ORDER BY c.captured_at DESC, c.rowid DESC`,
      )
      .all(row.url) as (CaptureRow & { palette_json: string | null })[];
  
    const base: Plain[] = rows.map((r) => {
      const signals = parse<SignalsPayload>(r.signals_json);
      const palette = parse<ColorPalettePayload>(r.palette_json);
      return {
        id: r.id,
        capturedAt: r.captured_at,
        status: r.status,
        title: signals?.title ?? "",
        width: r.screenshot_width,
        height: r.screenshot_height,
        scale: r.capture_scale,
        palette: (palette?.colors ?? []).slice(0, 8).map((c) => c.hex),
        headingFont: signals?.headingFont.family ?? null,
        bodyFont: signals?.bodyFont.family ?? null,
        pageHeight: signals?.pageHeight ?? null,
        contentWidth: signals?.mainContentWidth ?? null,
      };
    });
    const versions: HistoryVersion[] = base.map((v, i) => ({
      ...v,
      changes: diffVersions(base[i + 1], v, rows[i + 1] !== undefined && rows[i]!.content_hash === rows[i + 1]!.content_hash),
    }));
    return { url: row.url, count: versions.length, versions };
  });

/** The note of the site capture `id` belongs to, for use inside another query. It is stored on one version and read by all of them. */
export const noteOf = (db: Database, id: string): string => {
  const row = db
    .query(
      `SELECT a.value FROM annotations a JOIN captures c ON c.id = a.capture_id
       WHERE a.key = 'note' AND c.url = (SELECT url FROM captures WHERE id = ?) ORDER BY a.created_at DESC LIMIT 1`,
    )
    .get(id) as { value: string } | null;
  return row?.value ?? "";
};

export const noteFor = (db: Database, id: string): Effect.Effect<string, DatabaseError> => query("captures.note", () => noteOf(db, id));

/** Replaces the site's note (empty removes it). Returns the ids of its versions, to re-index; none when there is no such capture. */
export const setNote = (db: Database, id: string, note: string): Effect.Effect<string[], DatabaseError> =>
  query("captures.setNote", (): string[] => db.transaction(() => {
      const ids = (db.query(`SELECT id FROM captures WHERE url = (SELECT url FROM captures WHERE id = ?)`).all(id) as { id: string }[]).map((r) => r.id);
      if (!ids.length) return ids;
      db.run(`DELETE FROM annotations WHERE key = 'note' AND capture_id IN (${ids.map(() => "?").join(",")})`, ids);
      if (note) db.run(`INSERT INTO annotations (capture_id, key, value, created_at) VALUES (?, 'note', ?, ?)`, [id, note, Date.now()]);
      return ids;
    })());

/** Removes one capture and everything derived from it. The pictures in the blob store stay: other captures may share them. */
export const deleteCapture = (db: Database, id: string): Effect.Effect<boolean, DatabaseError> =>
  query("captures.deleteCapture", (): boolean => db.transaction(() => {
      // the note is about the site: while another version remains, it moves there
      db.run(
        `UPDATE OR IGNORE annotations SET capture_id =
           (SELECT id FROM captures WHERE url = (SELECT url FROM captures WHERE id = ?1) AND id <> ?1 ORDER BY captured_at DESC LIMIT 1)
         WHERE capture_id = ?1 AND key = 'note'
           AND EXISTS (SELECT 1 FROM captures WHERE url = (SELECT url FROM captures WHERE id = ?1) AND id <> ?1)`,
        [id],
      );
      for (const table of ["enrichments", "annotations", "search_fts", "search_vectors", "search_facets", "site_links", "seen_addresses"]) {
        db.run(`DELETE FROM ${table} WHERE capture_id = ?`, [id]);
      }
      return db.run(`DELETE FROM captures WHERE id = ?`, [id]).changes > 0;
    })());

export { toCanvasFailure };

const latestPayload = <T>(db: Database, captureId: string, kind: string): T | null => {
  const row = db
    .query(`SELECT payload_json FROM enrichments WHERE capture_id = ? AND kind = ? AND producer != ? ORDER BY created_at DESC LIMIT 1`)
    .get(captureId, kind, RETIRED_TAGGER) as { payload_json: string } | null;
  return row ? (JSON.parse(row.payload_json) as T) : null;
};

export const getCaptureDetail = (db: Database, id: string): Effect.Effect<CaptureDetail | null, DatabaseError> =>
  query("captures.getCaptureDetail", (): CaptureDetail | null => {
    const row = db
      .query(
        `SELECT c.*, ${LATEST_SIGNALS} AS signals_json FROM captures c WHERE c.id = ?`,
      )
      .get(id) as CaptureRow | null;
    if (!row) return null;
  
    const signals = parse<SignalsPayload>(row.signals_json);
    const reasons = (JSON.parse(row.degraded_reasons) as string[]).map((code) => ({ code, text: reasonText(code) }));
    const tags = latestPayload<{ tags: string[] }>(db, id, "visual_tags");
    const description = latestPayload<{ text: string }>(db, id, "design_description");
  
    return {
      id: row.id,
      url: row.url,
      urlRaw: row.url_raw,
      title: signals?.title ?? "",
      seoDescription: signals?.seoDescription ?? null,
      capturedAt: row.captured_at,
      durationMs: row.duration_ms,
      httpStatus: row.http_status,
      status: row.status,
      reasons,
      pageType: signals?.pageType ?? null,
      screenshot: { width: row.screenshot_width, height: row.screenshot_height, scale: row.capture_scale },
      signals,
      palette: latestPayload<ColorPalettePayload>(db, id, "color_palette"),
      tags: tags?.tags ?? [],
      description: description?.text ?? null,
      note: noteOf(db, id),
      look: latestPayload<Look>(db, id, "look"),
      hasVideo: !!row.video_asset,
      // the vectors stay here: only what names and places a part is sent
      sections: (latestPayload<{ sections: CaptureDetail["sections"] }>(db, id, "sections")?.sections ?? []).map(({ top, height, kind, text }) => ({ top, height, kind, text: text.slice(0, 160) })),
    };
  });

/** The capture's address; null when there is no such capture. */
export const captureUrl = (db: Database, id: string): Effect.Effect<string | null, DatabaseError> =>
  query("captures.url", (): string | null => (db.query(`SELECT url FROM captures WHERE id = ?`).get(id) as { url: string } | null)?.url ?? null);

export const getScreenshotAsset = (db: Database, id: string): Effect.Effect<string | null, DatabaseError> =>
  query("captures.getScreenshotAsset", (): string | null => {
    const row = db.query(`SELECT screenshot_asset FROM captures WHERE id = ?`).get(id) as { screenshot_asset: string } | null;
    return row?.screenshot_asset ?? null;
  });

export const getVideoAsset = (db: Database, id: string): Effect.Effect<string | null, DatabaseError> =>
  query("captures.getVideoAsset", (): string | null => (db.query(`SELECT video_asset FROM captures WHERE id = ?`).get(id) as { video_asset: string | null } | null)?.video_asset ?? null);

export interface FilterQuery {
  readonly type?: string | undefined;
  readonly status?: string | undefined;
}

/** The fonts and colours the library holds, for the search bar to suggest. Most used first. */
export const getSearchFacets = (db: Database): Effect.Effect<{ fonts: { name: string; count: number }[]; colors: string[] }, DatabaseError> =>
  query("captures.searchFacets", () => {
    const rows = db.query("SELECT heading_font, body_font FROM search_facets").all() as { heading_font: string | null; body_font: string | null }[];
    // "inter" and "Inter" are one font: counted once per capture, shown with a capital where there is one
    const names = new Map<string, string>();
    const counts = new Map<string, number>();
    for (const row of rows) {
      const used = [row.heading_font, row.body_font].filter((f): f is string => !!f);
      for (const f of used) if (!names.has(f.toLowerCase()) || f !== f.toLowerCase()) names.set(f.toLowerCase(), f);
      for (const key of new Set(used.map((f) => f.toLowerCase()))) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const fonts = [...counts].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ name: names.get(key)!, count }));
    const colors = (db.query("SELECT lower(hex) AS hex FROM search_colors GROUP BY lower(hex) ORDER BY sum(share) DESC").all() as { hex: string }[]).map((r) => r.hex);
    return { fonts, colors };
  });

/** Captures matching a filter alone, newest first. No text, so no model is needed. */
export const filterCaptureIds = (db: Database, { type, status }: FilterQuery): Effect.Effect<string[], DatabaseError> =>
  query("captures.filterCaptureIds", (): string[] => {
    const clauses: string[] = [];
    const params: string[] = [];
    if (type) {
      clauses.push("f.page_type = ?");
      params.push(type);
    }
    if (status) {
      clauses.push("c.status = ?");
      params.push(status);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return (
      db
        .query(
          `SELECT c.id FROM captures c LEFT JOIN search_facets f ON f.capture_id = c.id ${where} ORDER BY c.captured_at DESC`,
        )
        .all(...params) as { id: string }[]
    ).map((r) => r.id);
  });

export const captureStatuses = (db: Database, ids: readonly string[]): Effect.Effect<Map<string, CaptureStatus>, DatabaseError> =>
  query("captures.captureStatuses", (): Map<string, CaptureStatus> => {
    if (!ids.length) return new Map();
    const rows = db
      .query(`SELECT id, status FROM captures WHERE id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids) as { id: string; status: CaptureStatus }[];
    return new Map(rows.map((r) => [r.id, r.status]));
  });
