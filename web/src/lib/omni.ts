// What the search-and-add dock needs to know: what counts as a link, what a filter is, the
// last few searches, and the bar's material.
import { hostOf, type Item } from "./api"
import { GROUPS } from "./groups"

// ---------- links ----------

export const looksLikeUrl = (t: string) => /^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(t.trim()) || /^https?:\/\/\S+$/i.test(t.trim())

/** The links in a piece of typed or pasted text, and whether the text is nothing but links. */
export function parseLinks(text: string) {
  const tokens = text.split(/[\s,]+/).filter(Boolean)
  const links = tokens.filter(looksLikeUrl)
  return { links, only: links.length > 0 && links.length === tokens.length }
}

/** Two addresses are the same page when host and path match; the scheme and a trailing slash do not count. */
export function samePage(a: string, b: string) {
  const norm = (u: string) => {
    try {
      const url = new URL(/^https?:\/\//i.test(u) ? u : "https://" + u)
      return hostOf(url.href) + url.pathname.replace(/\/$/, "")
    } catch {
      return u
    }
  }
  return norm(a) === norm(b)
}

// ---------- filters ----------

export type Like = { id: string; name: string }
export type Filter = {
  type?: string | undefined
  status?: string | undefined
  /** colour names, #hex and font names: words the server reads as filters */
  terms?: string[] | undefined
  /** saved captures the results should look like */
  like?: Like[] | undefined
}
export type FilterOption = { dim: "type" | "status"; key: string; label: string; count: number }

const TYPES = GROUPS.filter((g) => !["capturing", "blocked", "failed"].includes(g.key))
const STATUSES = [
  { key: "partial", label: "Partial" },
  { key: "blocked", label: "Blocked" },
  { key: "failed", label: "Failed" },
]

export const hasFilter = (f: Filter) => !!(f.type || f.status || f.terms?.length || f.like?.length)
const statusOf = (it: Item) => (it.kind === "failure" ? "failed" : it.status)

/** The filters worth offering: only those that match something on this canvas. */
export function filterOptions(items: Iterable<Item>): FilterOption[] {
  const counts = new Map<string, number>()
  const add = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1)
  for (const it of items) {
    if (it.kind === "capture") add("type:" + (it.pageType ?? "other"))
    add("status:" + statusOf(it))
  }
  return [...TYPES.map((t) => ({ dim: "type" as const, ...t })), ...STATUSES.map((s) => ({ dim: "status" as const, ...s }))].map((o) => ({ ...o, count: counts.get(`${o.dim}:${o.key}`) ?? 0 })).filter((o) => o.count)
}

export function filterLabel(f: Filter) {
  const type = TYPES.find((t) => t.key === f.type)?.label
  const status = STATUSES.find((s) => s.key === f.status)?.label
  return [type, type ? status?.toLowerCase() : status, ...(f.terms ?? []), ...(f.like ?? []).map((l) => `like ${l.name}`)].filter(Boolean).join(", ")
}

/** The title of the results group. */
export function queryLabel(q: string, f: Filter) {
  if (!hasFilter(f)) return `Results for “${q}”`
  return q ? `“${q}” in ${filterLabel(f)}` : filterLabel(f)
}

export const EXAMPLES = ["dark minimalist saas landing", "dense technical docs", "editorial serif", "colorful portfolio grid"]

// ---------- recent searches ----------

const RECENT_KEY = "design-extractor.recent-searches"

export function recentSearches(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]")
  } catch {
    return []
  }
}

const store = (list: string[]) => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    // private window: the list simply does not persist
  }
  return list
}

export const rememberSearch = (q: string) => store([q, ...recentSearches().filter((r) => r !== q)].slice(0, 5))
/** Takes one past search off the list. Returns the list that is left. */
export const forgetSearch = (q: string) => store(recentSearches().filter((r) => r !== q))
/** Puts back a list that was just cleared or cut. */
export const restoreSearches = (list: string[]) => store(list)
export function clearSearches(): string[] {
  try {
    localStorage.removeItem(RECENT_KEY)
  } catch {
    // private window: nothing was stored in the first place
  }
  return []
}

// ---------- the bar's material (a choice the user makes, remembered in this browser) ----------

export const MATERIALS = [
  { key: "solid", label: "Solid" },
  { key: "frost", label: "Frost" },
  { key: "glass", label: "Glass" },
]
const MATERIAL_KEY = "design-extractor.bar-material"

export function savedMaterial() {
  try {
    const m = localStorage.getItem(MATERIAL_KEY)
    return MATERIALS.some((x) => x.key === m) ? m! : "frost"
  } catch {
    return "frost"
  }
}

export function setMaterial(m: string) {
  document.documentElement.dataset.omniGlass = m
  try {
    localStorage.setItem(MATERIAL_KEY, m)
  } catch {
    // private window: the choice lasts until the page is closed
  }
  window.dispatchEvent(new Event("omni-material"))
}

/** Tells the sweep where a box's bottom right corner is, as an angle seen from its centre. */
export function markCorner(el: HTMLElement | null) {
  if (!el || !el.offsetWidth) return
  el.style.setProperty("--omni-end", `${(90 + (Math.atan2(el.offsetHeight, el.offsetWidth) * 180) / Math.PI).toFixed(1)}deg`)
}
