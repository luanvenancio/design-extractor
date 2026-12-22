import type { PageType } from "@core/domain/capture";
import { fontWords, type FontStyle } from "./index-words";
import { COLOR_ALIASES, COLOR_RULES, type ColorTerm } from "./palette-match";

/**
 * Turns what a person typed into filters on the existing facets plus the words left over.
 * Deterministic: a fixed table of words, no model. Every rule that fires is named in `rules`,
 * so the interface can say "dark -> colour bucket dark" and the person can tell why a result is there.
 */

export type ColorBucket = "light" | "dark" | "mixed";

export interface InterpretedQuery {
  /** What is left for the word and meaning search once the filters are taken out. */
  readonly text: string;
  readonly bucket?: ColorBucket;
  readonly pageType?: PageType;
  readonly fontStyle?: FontStyle;
  /** Font names, each as its words ("sf pro" -> ["sf", "pro"]); a capture must use a font with all of them. */
  readonly fonts: readonly (readonly string[])[];
  readonly colors: readonly ColorTerm[];
  /** "blocked" in the query asks to see block pages, which search hides otherwise. */
  readonly includeBlocked: boolean;
  readonly rules: readonly string[];
}

export interface InterpretContext {
  /** Fonts the library uses, each as its words. Only these can be read as a font name. */
  readonly knownFonts: readonly (readonly string[])[];
  /** True when the word starts an address in the library ("notion" is a site before it is a font). */
  readonly isSiteWord: (word: string) => boolean;
}

const BUCKET_WORDS: Record<string, ColorBucket> = { dark: "dark", light: "light", mixed: "mixed" };

const PAGE_TYPE_WORDS: Record<string, PageType> = {
  docs: "docs",
  documentation: "docs",
  saas: "saas",
  ecommerce: "ecommerce",
  "e-commerce": "ecommerce",
  shop: "ecommerce",
  store: "ecommerce",
  editorial: "editorial",
  blog: "editorial",
  news: "editorial",
  portfolio: "portfolio",
};

const FONT_STYLE_WORDS: Record<string, FontStyle> = {
  serif: "serif",
  sans: "sans",
  "sans-serif": "sans",
  mono: "mono",
  monospace: "mono",
};

/** Words that name a font weight or cut, not a family: never read as the font being asked for. */
const GENERIC_FONT_WORDS = new Set(
  "sans serif mono variable text display pro vf var regular medium bold light book new std sf ui".split(" "),
);

const HEX = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i;

export const interpretQuery = (query: string, ctx: InterpretContext): InterpretedQuery => {
  const rules: string[] = [];
  // split on spaces only, so "sans-serif" and "#3b82f6" stay one word
  const words = query.toLowerCase().split(/[\s,]+/).filter(Boolean);
  const used = new Array<boolean>(words.length).fill(false);

  let bucket: ColorBucket | undefined;
  let pageType: PageType | undefined;
  let fontStyle: FontStyle | undefined;
  let includeBlocked = false;
  const colors: ColorTerm[] = [];
  const fonts: string[][] = [];

  // "sans serif" written as two words is one style
  for (let i = 0; i + 1 < words.length; i++) {
    if (words[i] === "sans" && words[i + 1] === "serif" && !fontStyle) {
      fontStyle = "sans";
      used[i] = used[i + 1] = true;
      rules.push('"sans serif" -> font style sans');
    }
  }

  // a font name of two or more words ("mona sans", "sf pro") before single words
  for (const known of [...ctx.knownFonts].filter((f) => f.length > 1).sort((a, b) => b.length - a.length)) {
    for (let i = 0; i + known.length <= words.length; i++) {
      if (known.every((w, k) => !used[i + k] && words[i + k] === w) && known.some((w) => !GENERIC_FONT_WORDS.has(w))) {
        known.forEach((_, k) => (used[i + k] = true));
        fonts.push([...known]);
        rules.push(`"${known.join(" ")}" -> font ${known.join(" ")}`);
      }
    }
  }

  words.forEach((w, i) => {
    if (used[i]) return;
    const take = (rule: string): void => {
      used[i] = true;
      rules.push(rule);
    };
    if (w === "blocked") {
      includeBlocked = true;
      take('"blocked" -> include block pages');
    } else if (BUCKET_WORDS[w] && !bucket) {
      bucket = BUCKET_WORDS[w];
      take(`"${w}" -> colour bucket ${bucket}`);
    } else if (PAGE_TYPE_WORDS[w] && !pageType) {
      pageType = PAGE_TYPE_WORDS[w];
      take(`"${w}" -> page type ${pageType}`);
    } else if (FONT_STYLE_WORDS[w] && !fontStyle) {
      fontStyle = FONT_STYLE_WORDS[w];
      take(`"${w}" -> font style ${fontStyle}`);
    } else if (HEX.test(w)) {
      colors.push({ kind: "hex", hex: w });
      take(`"${w}" -> palette near ${w}`);
    } else if (COLOR_RULES[COLOR_ALIASES[w] ?? w] && !(w === "white" && words[i + 1] === "space")) {
      // "white space" is layout, not a colour
      const name = COLOR_ALIASES[w] ?? w;
      colors.push({ kind: "name", name });
      take(`"${w}" -> palette has ${name}`);
    } else if (
      w.length >= 3 &&
      !GENERIC_FONT_WORDS.has(w) &&
      !ctx.isSiteWord(w) &&
      ctx.knownFonts.some((f) => f.includes(w))
    ) {
      fonts.push([w]);
      take(`"${w}" -> font ${w}`);
    }
  });

  return {
    text: words.filter((_, i) => !used[i]).join(" "),
    ...(bucket ? { bucket } : {}),
    ...(pageType ? { pageType } : {}),
    ...(fontStyle ? { fontStyle } : {}),
    fonts,
    colors,
    includeBlocked,
    rules,
  };
};

/** Font words of every font the library uses, from the family names stored in the facets. */
export const knownFontWords = (families: readonly string[]): string[][] => {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const family of families) {
    const w = fontWords(family);
    const key = w.join(" ");
    if (w.length && !seen.has(key)) {
      seen.add(key);
      out.push(w);
    }
  }
  return out;
};
