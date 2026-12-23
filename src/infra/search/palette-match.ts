import { Effect } from "effect";
import type { DatabaseError } from "@core/errors/domain";
import { query } from "@infra/sqlite/query";
import type { Database } from "bun:sqlite";

/** Colour arithmetic for matching a query to a capture's palette. Pure, except matchPalette, which reads search_colors. */

export interface Hsl {
  readonly hue: number; // 0..360
  readonly sat: number; // 0..1
  readonly light: number; // 0..1
}

export const parseHex = (hex: string): [number, number, number] | null => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};

export const hexToHsl = (hex: string): Hsl | null => {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { hue: 0, sat: 0, light };
  const sat = d / (1 - Math.abs(2 * light - 1));
  const hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: (hue * 60 + 360) % 360, sat, light };
};

/** CIE Lab (D65), for a distance that follows what the eye sees. */
export const hexToLab = (hex: string): [number, number, number] | null => {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const lin = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const [r, g, b] = lin;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};

const deltaE = (a: [number, number, number], b: [number, number, number]): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * What each colour word means, as a test on a palette colour's hue, saturation
 * and lightness. A colour only counts when it covers at least `minShare` of the
 * card picture: accent colours are small (0.4% of a mostly white page is a button),
 * while black, white and gray must be large to describe a page.
 */
export interface ColorRule {
  readonly minShare: number;
  readonly test: (c: Hsl) => boolean;
}

const chromatic = (from: number, to: number, light: [number, number] = [0.12, 0.92]): ColorRule => ({
  minShare: 0.004,
  test: (c) => c.sat >= 0.3 && c.light >= light[0] && c.light <= light[1] && c.hue >= from && c.hue < to,
});

export const COLOR_RULES: Readonly<Record<string, ColorRule>> = {
  red: { minShare: 0.004, test: (c) => c.sat >= 0.4 && c.light >= 0.25 && c.light <= 0.7 && (c.hue < 15 || c.hue >= 345) },
  orange: chromatic(15, 45, [0.3, 0.85]),
  yellow: chromatic(45, 70, [0.4, 0.9]),
  green: chromatic(70, 165),
  teal: chromatic(165, 200),
  blue: chromatic(200, 255),
  purple: chromatic(255, 300),
  pink: chromatic(300, 345, [0.4, 0.92]),
  brown: { minShare: 0.02, test: (c) => c.sat >= 0.3 && c.sat <= 0.75 && c.light >= 0.12 && c.light <= 0.4 && c.hue >= 15 && c.hue < 45 },
  black: { minShare: 0.15, test: (c) => c.light <= 0.1 },
  white: { minShare: 0.3, test: (c) => c.light >= 0.95 },
  gray: { minShare: 0.1, test: (c) => c.sat <= 0.1 && c.light > 0.2 && c.light < 0.8 },
};

export const COLOR_ALIASES: Readonly<Record<string, string>> = {
  violet: "purple",
  cyan: "teal",
  grey: "gray",
};

export type ColorTerm = { readonly kind: "name"; readonly name: string } | { readonly kind: "hex"; readonly hex: string };

/** A hex colour matches a palette colour closer than this (CIE76 delta-E; about 2.3 is just noticeable).
 * A person picks a hex by eye or from another site, so "near" is meant: at 18 a common blue (#3b82f6) found nothing. */
const HEX_MAX_DELTA_E = 30;
const HEX_MIN_SHARE = 0.004;

/**
 * Captures whose palette has a colour matching every term, with a score:
 * the summed share of the matching colours (a page that is mostly purple outranks one with a purple link).
 */
export const matchPalette = (db: Database, terms: readonly ColorTerm[]): Effect.Effect<Map<string, number>, DatabaseError> =>
  query("search.palette", (): Map<string, number> => {
    const rows = db.query("SELECT capture_id, hex, share, hue, sat, light FROM search_colors").all() as {
      capture_id: string;
      hex: string;
      share: number;
      hue: number;
      sat: number;
      light: number;
    }[];
  
    let result = null as Map<string, number> | null;
    for (const term of terms) {
      const scores = new Map<string, number>();
      const target = term.kind === "hex" ? hexToLab(term.hex) : null;
      const rule = term.kind === "name" ? COLOR_RULES[term.name] : undefined;
      for (const r of rows) {
        let hit: boolean;
        if (target) {
          const lab = hexToLab(r.hex);
          hit = r.share >= HEX_MIN_SHARE && lab !== null && deltaE(lab, target) <= HEX_MAX_DELTA_E;
        } else if (rule) {
          hit = r.share >= rule.minShare && rule.test({ hue: r.hue, sat: r.sat, light: r.light });
        } else hit = false;
        if (hit) scores.set(r.capture_id, (scores.get(r.capture_id) ?? 0) + r.share);
      }
      const previous: Map<string, number> | null = result;
      result = previous === null ? scores : new Map([...previous].filter(([id]) => scores.has(id)).map(([id, s]) => [id, s + scores.get(id)!] as [string, number]));
    }
    return result ?? new Map();
  });
