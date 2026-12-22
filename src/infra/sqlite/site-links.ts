import type { Database } from "bun:sqlite";
import type { PageLink } from "@core/domain/types";

/** Replaces what was known about the capture's menu links. */
export const saveLinks = (db: Database, captureId: string, links: readonly PageLink[]): void => {
  db.run(`INSERT OR REPLACE INTO site_links (capture_id, links_json, found_at) VALUES (?, ?, ?)`, [captureId, JSON.stringify(links), Date.now()]);
};

/** Null when the capture's links were never read; an empty list when the page had none. */
export const readLinks = (db: Database, captureId: string): PageLink[] | null => {
  const row = db.query(`SELECT links_json FROM site_links WHERE capture_id = ?`).get(captureId) as { links_json: string } | null;
  return row ? (JSON.parse(row.links_json) as PageLink[]) : null;
};
