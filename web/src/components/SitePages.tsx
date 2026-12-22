// "More pages of this site", in the details panel: the site's other saved pages (a click opens
// that card) and the pages its menu links to, to tick and capture. Nothing is ticked in advance.
// A capture made before menu links were kept has none: "Find pages" reads its menu once.
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { fetchSitePages, findSitePages, type Capture, type SitePages as Pages } from "@/lib/api"

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-ring"

const addressOf = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")
const hostOf = (u: string) => URL.canParse(u) ? new URL(u).hostname.replace(/^www\./, "") : ""
/** What tells one page of a site from another: its path, with its host when that is another one of the site (docs.acme.dev). */
const pathOf = (u: string, from: string) => {
  if (!URL.canParse(u)) return u
  const url = new URL(u)
  const path = decodeURI(url.pathname + url.search) || "/"
  return hostOf(u) === hostOf(from) ? path : addressOf(u)
}

/**
 * `refreshKey` changes when the site's saved captures or open jobs do, and the lists are read again.
 * Renders nothing until the first answer for this capture is in.
 */
export function SitePages({ item, refreshKey, onOpen, onAdd, wrap }: { item: Capture; refreshKey: string; onOpen: (id: string) => void; onAdd: (urls: string[]) => void; wrap: (body: React.ReactNode) => React.ReactNode }) {
  const [pages, setPages] = useState<{ id: string; pages: Pages } | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(() => new Set())
  const [finding, setFinding] = useState<{ id: string; error: string | null; busy: boolean } | null>(null)

  useEffect(() => {
    setTicked(new Set())
    setFinding(null)
  }, [item.id])
  useEffect(() => {
    let alive = true
    fetchSitePages(item.id).then(
      (p) => alive && setPages({ id: item.id, pages: p }),
      () => {}
    )
    return () => {
      alive = false
    }
  }, [item.id, refreshKey])

  const mine = pages?.id === item.id ? pages.pages : null
  // ticks of pages no longer offered (captured, or being captured) go
  useEffect(() => {
    if (!mine) return
    setTicked((t) => {
      const left = new Set([...t].filter((u) => mine.candidates.some((c) => c.url === u)))
      return left.size === t.size ? t : left
    })
  }, [mine])
  if (!mine) return null

  const find = () => {
    const id = item.id
    setFinding({ id, error: null, busy: true })
    findSitePages(id).then(
      (p) => {
        setPages((now) => (now && now.id !== id ? now : { id, pages: p }))
        setFinding((f) => (f?.id === id ? null : f))
      },
      (e: Error) => setFinding((f) => (f?.id === id ? { id, error: e.message || "Could not read the site's menu", busy: false } : f))
    )
  }
  const busy = finding?.id === item.id && finding.busy
  const error = finding?.id === item.id ? finding.error : null
  const toggle = (url: string) =>
    setTicked((t) => {
      const next = new Set(t)
      if (next.has(url)) next.delete(url)
      else next.add(url)
      return next
    })
  const capture = () => {
    const urls = mine.candidates.map((c) => c.url).filter((u) => ticked.has(u))
    if (!urls.length) return
    onAdd(urls)
    setTicked(new Set())
  }
  const n = ticked.size

  return wrap(
    <div className="flex flex-col gap-3">
      {mine.saved.length > 0 && (
        <ul className="-mx-1 flex flex-col">
          {mine.saved.map((p) => (
            <li key={p.id}>
              <button onClick={() => onOpen(p.id)} className={`flex w-full min-w-0 items-baseline gap-2 rounded-md px-1 py-1 text-left text-[13px] hover:bg-secondary ${focusRing}`}>
                <span className="min-w-0 truncate">{p.title || pathOf(p.url, item.url)}</span>
                <span className="ml-auto max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{pathOf(p.url, item.url)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {mine.links === "unread" && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Button variant="outline" size="xs" disabled={busy} onClick={find}>
            {busy ? "Reading the menu…" : "Find pages"}
          </Button>
          {error && <span className="text-xs text-muted-foreground">{error}</span>}
        </div>
      )}

      {mine.links === "read" && mine.candidates.length > 0 && (
        <div>
          <ul className="-mx-1 flex flex-col">
            {mine.candidates.map((c) => (
              <li key={c.url}>
                <label className="flex min-w-0 cursor-pointer items-baseline gap-2.5 rounded-md px-1 py-1 text-[13px] hover:bg-secondary has-focus-visible:ring-2 has-focus-visible:ring-ring">
                  <input type="checkbox" checked={ticked.has(c.url)} onChange={() => toggle(c.url)} className="relative top-0.5 size-3.5 shrink-0 accent-foreground outline-none" />
                  <span className="min-w-0 truncate">{c.label}</span>
                  <span className="ml-auto max-w-[55%] min-w-0 shrink-0 truncate text-xs text-muted-foreground" title={c.url}>
                    {pathOf(c.url, item.url)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button variant="outline" size="xs" className="mt-2" disabled={n === 0} onClick={capture}>
            Capture {n} {n === 1 ? "page" : "pages"}
          </Button>
        </div>
      )}

      {mine.links === "read" && !mine.candidates.length && !mine.saved.length && <p className="text-[13px] text-muted-foreground">No other pages found in this site's menu.</p>}
    </div>
  )
}
