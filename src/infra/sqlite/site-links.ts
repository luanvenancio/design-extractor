import type { Database } from "bun:sqlite";
import type { PageLink } from "@core/domain/types";
import { query } from "./query";

/** Replaces what was known about the capture's menu links. */
export const saveLinks = (db: Database, captureId: string, links: readonly PageLink[]) =>
  query("siteLinks.save", () => {
    db.run(`INSERT OR REPLACE INTO site_links (capture_id, links_json, found_at) VALUES (?, ?, ?)`, [captureId, JSON.stringify(links), Date.now()]);
  });

/** An address that led to a saved capture without storing one (a redirect), so it is not offered again. */
export const noteSeenAddress = (db: Database, address: string, captureId: string) =>
  query("seenAddresses.save", () => {
    db.run(`INSERT OR REPLACE INTO seen_addresses (url, capture_id) VALUES (?, ?)`, [address, captureId]);
  });

/**
 * Null when the capture's links were never read; an empty list when the page had none.
 * Plain, for use inside a `query` that reads more than this.
 */
export const readLinks = (db: Database, captureId: string): PageLink[] | null => {
  const row = db.query(`SELECT links_json FROM site_links WHERE capture_id = ?`).get(captureId) as { links_json: string } | null;
  return row ? (JSON.parse(row.links_json) as PageLink[]) : null;
};
