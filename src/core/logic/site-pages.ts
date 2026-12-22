import type { PageLink } from "@core/domain/types";
import { siteKey } from "./site";
import { normalizeUrl } from "./url";

const MAX_CANDIDATES = 12;
/** Best first; a page that is none of these comes after all of them. */
const KINDS = ["pricing", "docs", "blog", "changelog", "about", "customers", "features"].map((kind) => new RegExp(`\\b${kind}\\b`, "i"));
/** Files, not pages: documents, pictures, media, archives, and the text and data files (llms.txt, feeds, sitemaps) menus link to. */
const FILE = /\.(pdf|zip|gz|tar|dmg|exe|png|jpe?g|svg|webp|avif|gif|ico|mp4|webm|mov|mp3|wav|txt|md|xml|rss|atom|json|csv|docx?|xlsx?|pptx?)$/i;
/** Sign-in, sign-up and legal pages say little about a site's design. */
/** Whole words only: "designing" and "blog-index" are not sign-in pages. */
const NOT_OFFERED = /(?<![a-z])((sign|log)[-_ ]?(in|up)|register|privacy|terms|cookies?|legal)(?![a-z])/i;
/** An address stored as https is the same page as the menu's http link to it, and the reverse. */
const schemeless = (url: string) => url.replace(/^https?:/, "");

/** The pages worth offering out of a page's menu links: same site, not the page itself, not already `taken`. */
export const pageCandidates = (pageUrl: string, links: readonly PageLink[], taken: ReadonlySet<string>): { url: string; label: string }[] => {
  const site = siteKey(pageUrl);
  const seen = new Set([...taken, normalizeUrl(pageUrl) ?? pageUrl].map(schemeless));
  const found: { url: string; label: string; rank: number }[] = [];
  for (const { href, text } of links) {
    // checked before normalising, which would read "mailto:a@b.c" as a bare host
    if (!URL.canParse(href) || !/^https?:$/.test(new URL(href).protocol)) continue;
    const url = normalizeUrl(href);
    if (!url || seen.has(schemeless(url)) || siteKey(url) !== site) continue;
    const { hostname, pathname } = new URL(url);
    const words = text.replace(/\s+/g, " ").trim();
    if (FILE.test(pathname) || NOT_OFFERED.test(pathname) || NOT_OFFERED.test(words)) continue;
    seen.add(schemeless(url));
    const subdomain = hostname.endsWith(`.${site}`) ? hostname.slice(0, -site.length - 1) : "";
    const kind = KINDS.findIndex((k) => [pathname, subdomain, words].some((part) => k.test(part)));
    found.push({ url, label: words || pathname, rank: kind < 0 ? KINDS.length : kind });
  }
  // the sort is stable: within a kind, the menu's own order stays
  return found
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_CANDIDATES)
    .map(({ url, label }) => ({ url, label }));
};
