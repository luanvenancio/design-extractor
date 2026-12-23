// What the word being typed into the bar could become: a colour, a #hex, a page type, a
// status, a font, or ("@") a saved capture.
import type { Facets } from "./api"
import type { Filter, FilterOption } from "./omni"

/** The colour words the server knows (COLOR_RULES in src/infra/search/palette-match.ts). */
export const SWATCHES: Record<string, string> = {
  red: "#e5484d",
  orange: "#f76b15",
  yellow: "#ffc53d",
  green: "#30a46c",
  teal: "#12a594",
  blue: "#3b82f6",
  purple: "#8e4ec6",
  pink: "#d6409f",
  brown: "#8d6748",
  black: "#000000",
  white: "#ffffff",
  gray: "#8c8c8c",
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
const fullHex = (h: string) => (h.length === 4 ? "#" + [...h.slice(1)].map((c) => c + c).join("") : h).toLowerCase()

export type Suggestion =
  | { kind: "term"; value: string; hint: string; swatch?: string }
  | { kind: "option"; option: FilterOption; value: string; hint: string }
  | { kind: "like"; id: string; value: string; hint: string }

export function suggest(word: string, filter: Filter, facets: Facets, options: FilterOption[], saved: { id: string; title: string; address: string }[]): Suggestion[] {
  const w = word.toLowerCase()
  if (w.startsWith("@")) {
    const q = w.slice(1)
    return saved
      .filter((s) => `${s.title} ${s.address}`.toLowerCase().includes(q) && !filter.like?.some((l) => l.id === s.id))
      .slice(0, 5)
      .map((s) => ({ kind: "like", id: s.id, value: s.title, hint: "More like this" }))
  }
  const has = (v: string) => !!filter.terms?.includes(v)
  const term = (value: string, hint: string, swatch?: string): Suggestion => ({ kind: "term", value, hint, ...(swatch ? { swatch } : {}) })
  if (w.startsWith("#")) {
    if (HEX.test(w)) return has(fullHex(w)) ? [] : [term(fullHex(w), "Colour", fullHex(w))]
    // part of a hex: the colours in the library that start this way
    return w.length < 2 ? [] : facets.colors.filter((h) => h.startsWith(w) && !has(h)).slice(0, 5).map((h) => term(h, "In your library", h))
  }
  if (w.length < 2) return []
  const starts = (name: string) => name.toLowerCase().startsWith(w) || name.toLowerCase().split(" ").some((p) => p.startsWith(w))
  return [
    ...Object.entries(SWATCHES).filter(([name]) => starts(name) && !has(name)).map(([name, hex]) => term(name, "Colour", hex)),
    ...options.filter((o) => filter[o.dim] !== o.key && starts(o.label)).map((o): Suggestion => ({ kind: "option", option: o, value: o.label, hint: `${o.dim === "type" ? "Type" : "Status"}, ${o.count.toLocaleString("en-US")}` })),
    ...facets.fonts.filter((f) => starts(f.name) && !has(f.name)).map((f) => term(f.name, `Font, ${f.count}`)),
  ].slice(0, 6)
}

/** The suggestion a space should accept: a colour, hex or font typed out in full. */
export function exactTerm(word: string, facets: Facets): string | null {
  const w = word.toLowerCase()
  if (HEX.test(w)) return fullHex(w)
  if (w in SWATCHES) return w
  // not while a longer name starts the same way ("geist" and "geist mono")
  if (facets.fonts.some((f) => f.name.toLowerCase().startsWith(w + " "))) return null
  return facets.fonts.find((f) => f.name.toLowerCase() === w)?.name ?? null
}
