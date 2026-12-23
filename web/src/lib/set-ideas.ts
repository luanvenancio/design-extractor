// What the app can say about sets on its own: the page types as sets, and pages to offer. No React.
import { titleOf, type Capture, type Item } from "./api"
import { GROUPS } from "./groups"

/** A set as the canvas and the bar show it. `auto`: a page type, made by the app, read and never edited. */
export type SetView = { id: string; name: string; urls: string[]; createdAt: number; archived: boolean; auto?: true }

const TYPES = GROUPS.filter((g) => !["capturing", "other", "blocked", "failed"].includes(g.key))

export const pageTypeSets = (items: readonly Item[]): SetView[] =>
  TYPES.map((g): SetView => ({
    id: `auto:${g.key}`,
    name: g.label,
    createdAt: 0,
    archived: false,
    auto: true,
    urls: items.flatMap((it) => (it.kind === "capture" && it.status !== "blocked" && it.pageType === g.key ? [it.url] : [])),
  })).filter((s) => s.urls.length)

/** Each set with the pages that are saved now: one whose captures were all deleted has no card, so it is not counted. */
export function savedOnly<S extends { urls: string[] }>(sets: readonly S[], captures: readonly Capture[]): S[] {
  const saved = new Set(captures.map((c) => c.url))
  return sets.map((s) => ({ ...s, urls: s.urls.filter((u) => saved.has(u)) }))
}

/** Up to three saved pages for a set, each with its reason: from a member's site, or of the kind the set is about. */
export function suggestPages(set: SetView, captures: readonly Capture[]): { id: string; why: string }[] {
  const has = new Set(set.urls)
  const mine = captures.filter((c) => has.has(c.url))
  const rest = captures.filter((c) => !has.has(c.url) && c.status !== "blocked")
  // the kind of page the set is about: said in its name, or what most of it is
  const name = set.name.toLowerCase()
  const type =
    TYPES.find((g) => name.includes(g.key) || name.includes(g.label.toLowerCase())) ??
    TYPES.find((g) => mine.filter((c) => c.pageType === g.key).length * 2 > mine.length)
  const sites = new Set(mine.map((c) => c.site))
  const picks = [
    ...rest.filter((c) => sites.has(c.site)).map((c) => ({ c, why: `Also on ${c.site}` })),
    ...(type ? rest.filter((c) => c.pageType === type.key).map((c) => ({ c, why: `${type.label} page` })) : []),
  ]
  // two captures that read the same are no use as two suggestions
  const taken = new Set(mine.map(titleOf))
  const out: { id: string; why: string }[] = []
  for (const { c, why } of picks) {
    if (out.length === 3) break
    if (taken.has(titleOf(c))) continue
    taken.add(titleOf(c))
    out.push({ id: c.id, why })
  }
  return out
}
