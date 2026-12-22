import type { FontSignal } from "@core/domain/capture";

/**
 * Words the full-text index holds besides title, description and tags. All pure:
 * what a capture's address, fonts and colour say, written as plain words so a
 * query such as "stripe", "inter" or "serif" finds them.
 */

/** "https://docs.stripe.com/payments?x=1" -> "docs.stripe.com/payments". The index tokenizer splits on punctuation. */
export const addressWords = (url: string): string => {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, "")} ${u.pathname.replace(/[/_-]+/g, " ").trim()}`.trim();
  } catch {
    return url.replace(/^[a-z]+:\/\//i, "").replace(/^www\./, "");
  }
};

/** "NotionInter" -> ["notion", "inter"]; "SF Pro Text" -> ["sf", "pro", "text"]. */
export const fontWords = (family: string): string[] =>
  family
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export type FontStyle = "serif" | "sans" | "mono";

const SERIF_NAMES = [
  "times", "georgia", "garamond", "playfair", "merriweather", "lora", "baskerville", "caslon", "tiempos", "canela",
  "freight", "charter", "cambria", "palatino", "didot", "bodoni", "newsreader", "fraunces", "crimson", "cormorant",
  "source serif", "pt serif", "noto serif", "libre", "spectral", "gt sectra", "domine", "bitter", "roboto serif",
];
const MONO_NAMES = ["mono", "courier", "consolas", "menlo", "monaco", "code", "typewriter"];

/**
 * Serif, sans or monospace, from the family name alone (no font files are read):
 * a name with "sans" or "grotesk" is sans, a name in a short list of well-known
 * serifs (or containing "serif") is serif, "mono"-like names are mono, anything else is sans
 * because that is what most web fonts are. Null when there is no family.
 */
export const fontStyle = (family: string | null | undefined): FontStyle | null => {
  if (!family) return null;
  const f = family.toLowerCase();
  if (MONO_NAMES.some((m) => f.includes(m))) return "mono";
  if (/sans|grotesk|grotesque/.test(f)) return "sans";
  if (/serif/.test(f) || SERIF_NAMES.some((s) => f.includes(s))) return "serif";
  return "sans";
};

/** Font names and their style words, for the "fonts" column. */
export const fontText = (heading: FontSignal | undefined, body: FontSignal | undefined): string => {
  const parts: string[] = [];
  for (const family of new Set([heading?.family, body?.family])) {
    if (!family) continue;
    parts.push(family, ...fontWords(family), fontStyle(family) ?? "");
  }
  return parts.filter(Boolean).join(" ");
};

/** Page type and light/dark/mixed as words, plus the plain-language names people use for them. */
export const facetText = (pageType: string | null, bucket: string | null): string => {
  const synonyms: Record<string, string> = {
    docs: "documentation",
    ecommerce: "shop store",
    editorial: "article news blog",
    apps: "application",
    saas: "software product",
  };
  return [pageType, pageType ? synonyms[pageType] : null, bucket, bucket === "dark" ? "dark mode" : null].filter(Boolean).join(" ");
};
