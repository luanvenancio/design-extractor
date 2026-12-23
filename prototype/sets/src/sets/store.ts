// PROTOTYPE. Sets live in this browser's localStorage. Nothing is written to the library.
import { useEffect, useState } from "react"
import type { Capture, Item } from "@/lib/api"

/** Members are addresses, not capture ids: "Capture again" keeps a site in its sets. */
export type CSet = { id: string; name: string; urls: string[]; archived?: boolean; /** a page type, made by the app: read, saved as a set, never edited */ auto?: boolean }

// the key the earlier rounds used, so the sets made while trying them are still there
const KEY = "proto-sets.B"
const CHANGED = "proto-sets"

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as CSet[] | null
  } catch {
    return null
  }
}

function seed(items: Item[]): CSet[] {
  const caps = items.filter((i): i is Capture => i.kind === "capture" && i.status !== "blocked")
  const of = (type: string, n: number, from: number) => {
    const mine = caps.filter((c) => c.pageType === type)
    return (mine.length >= 3 ? mine : caps.slice(from)).slice(0, n).map((c) => c.url)
  }
  const atlas = of("saas", 8, 0)
  return [
    { id: "atlas", name: "References for project Atlas", urls: atlas },
    { id: "docs", name: "Docs worth copying", urls: [...new Set([...of("docs", 5, 8), ...atlas.slice(0, 2)])] },
    { id: "folio", name: "Portfolio ideas", urls: of("portfolio", 6, 13) },
  ]
}

export function useSets(items: Item[]) {
  const [sets, setSets] = useState(load)
  const save = (next: CSet[]) => {
    localStorage.setItem(KEY, JSON.stringify(next))
    setSets(next)
    window.dispatchEvent(new Event(CHANGED))
  }
  useEffect(() => {
    const read = () => setSets(load())
    window.addEventListener(CHANGED, read)
    return () => window.removeEventListener(CHANGED, read)
  }, [])
  useEffect(() => {
    if (!sets && items.length) save(seed(items))
  })
  const all = sets ?? []
  const list = all.filter((s) => !s.archived)
  // every change reads what is stored now, so an Undo pressed later does not bring back an old list
  const now = () => load() ?? []
  const change = (id: string, f: (s: CSet) => CSet) => save(now().map((s) => (s.id === id ? f(s) : s)))
  return {
    sets: list,
    archived: all.filter((s) => s.archived),
    setsOf: (url: string) => list.filter((s) => s.urls.includes(url)),
    put: (id: string, urls: string[], on: boolean) => change(id, (s) => ({ ...s, urls: on ? [...new Set([...s.urls, ...urls])] : s.urls.filter((u) => !urls.includes(u)) })),
    create(name: string, urls: string[]) {
      const id = Math.random().toString(36).slice(2, 8)
      save([...now(), { id, name, urls }])
      return id
    },
    rename: (id: string, name: string) => change(id, (s) => ({ ...s, name })),
    archive: (id: string, on: boolean) => change(id, (s) => ({ ...s, archived: on })),
    /** For good. Returns what puts it back where it was. */
    remove(id: string) {
      const before = now()
      const at = before.findIndex((s) => s.id === id)
      const gone = before[at]
      save(before.filter((s) => s.id !== id))
      return () => {
        const next = now()
        if (gone) next.splice(at, 0, gone)
        save(next)
      }
    },
  }
}
export type Sets = ReturnType<typeof useSets>
