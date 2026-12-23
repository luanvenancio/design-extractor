// "More pages of this site", in the details panel: the site's other saved pages (a click opens
// that card) and the pages its menu links to, to tick and capture. Nothing is ticked in advance.
// A capture made before menu links were kept has none: "Find pages" reads its menu once.
import { useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Grouped, Pictures, useVariant } from "@/variants/site-pages"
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
 * Renders nothing until the first answer is in. When the panel moves to another capture, the last
 * answer stays (busy, nothing in it can be used) until this one's comes, so the panel does not jump.
 * Opening a saved page moves focus to the panel's title (`[data-panel-title]`): the button is gone.
 */
export function SitePages({ item, refreshKey, onOpen, onAdd, wrap }: { item: Capture; refreshKey: string; onOpen: (id: string) => void; onAdd: (urls: string[]) => Promise<boolean>; wrap: (body: React.ReactNode) => React.ReactNode }) {
  const [pages, setPages] = useState<{ id: string; url: string; pages: Pages } | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(() => new Set())
  // carries its capture's id, so it is still known when the panel comes back to that capture
  const [finding, setFinding] = useState<{ id: string; error: string | null; busy: boolean } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const opening = useRef<string | null>(null)
  const itemId = useRef(item.id)
  const { variant, picker } = useVariant()

  useEffect(() => {
    itemId.current = item.id
    setTicked(new Set())
    if (opening.current !== item.id) return
    opening.current = null
    root.current?.closest("aside")?.querySelector<HTMLElement>("[data-panel-title]")?.focus()
  }, [item.id])
  useEffect(() => {
    let alive = true
    const { id, url } = item
    fetchSitePages(id).then(
      (p) => alive && setPages({ id, url, pages: p }),
      // no answer for this capture: an older one is not left standing in for it
      () => alive && setPages((now) => (now && now.id !== id ? null : now))
    )
    return () => {
      alive = false
    }
  }, [item.id, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const mine = pages?.id === item.id ? pages.pages : null
  // ticks of pages no longer offered (captured, or being captured) go
  useEffect(() => {
    if (!mine) return
    setTicked((t) => {
      const left = new Set([...t].filter((u) => mine.candidates.some((c) => c.url === u)))
      return left.size === t.size ? t : left
    })
  }, [mine])
  if (!pages) return null
  // the answer shown: this capture's, or the last one while this one's is on its way
  const shown = pages.pages
  const stale = !mine
  const from = pages.url

  const find = () => {
    if (stale) return
    const { id, url } = item
    setFinding({ id, error: null, busy: true })
    findSitePages(id).then(
      (p) => {
        setPages((now) => (now && now.id !== id ? now : { id, url, pages: p }))
        setFinding((f) => (f?.id === id ? null : f))
      },
      (e: unknown) => setFinding((f) => (f?.id === id ? { id, error: (e instanceof Error && e.message) || "Could not read the site's menu", busy: false } : f))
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
  const capture = async () => {
    if (!mine) return
    const id = item.id
    const urls = mine.candidates.map((c) => c.url).filter((u) => ticked.has(u))
    if (!urls.length) return
    // the ticks go only once the links were taken; a paste still being sent takes nothing
    if (!(await onAdd(urls))) return
    setTicked((t) => (id === itemId.current ? new Set([...t].filter((u) => !urls.includes(u))) : t))
  }
  const open = (id: string) => {
    if (stale) return
    opening.current = id
    onOpen(id)
  }
  const n = ticked.size
  const setMany = (urls: string[], on: boolean) => setTicked((t) => new Set(on ? [...t, ...urls] : [...t].filter((u) => !urls.includes(u))))
  const Body = variant === "grouped" ? Grouped : variant === "pictures" ? Pictures : null

  return wrap(
    <div ref={root} aria-busy={stale || undefined} inert={stale} className="flex flex-col gap-3">
      {picker}
      {Body && <Body shown={shown} from={from} ticked={ticked} toggle={toggle} setMany={setMany} open={open} capture={() => void capture()} onAdd={onAdd} pathOf={pathOf} />}

      {!Body && shown.saved.length > 0 && (
        <ul className="-mx-1 flex flex-col">
          {shown.saved.map((p) => (
            <li key={p.id}>
              <button onClick={() => open(p.id)} className={`flex w-full min-w-0 items-baseline gap-2 rounded-md px-1 py-1 text-left text-[13px] hover:bg-secondary ${focusRing}`}>
                <span className="min-w-0 truncate">{p.title || pathOf(p.url, from)}</span>
                <span className="ml-auto max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{pathOf(p.url, from)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {shown.links === "unread" && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Button variant="outline" size="xs" disabled={busy} onClick={find}>
            {busy ? "Reading the menu…" : "Find pages"}
          </Button>
          {error && <span className="text-xs text-muted-foreground">{error}</span>}
        </div>
      )}

      {!Body && shown.links === "read" && shown.candidates.length > 0 && (
        <div>
          <ul className="-mx-1 flex flex-col">
            {shown.candidates.map((c) => (
              <li key={c.url}>
                <label className="flex min-w-0 cursor-pointer items-baseline gap-2.5 rounded-md px-1 py-1 text-[13px] hover:bg-secondary has-focus-visible:ring-2 has-focus-visible:ring-ring">
                  <input type="checkbox" checked={ticked.has(c.url)} onChange={() => toggle(c.url)} className="relative top-0.5 size-3.5 shrink-0 accent-foreground outline-none" />
                  <span className="min-w-0 truncate">{c.label}</span>
                  <span className="ml-auto max-w-[55%] min-w-0 shrink-0 truncate text-xs text-muted-foreground" title={c.url}>
                    {pathOf(c.url, from)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <Button variant="outline" size="xs" className="mt-2" disabled={n === 0} onClick={() => void capture()}>
            Capture {n} {n === 1 ? "page" : "pages"}
          </Button>
        </div>
      )}

      {shown.links === "read" && !shown.candidates.length && !shown.saved.length && <p className="text-[13px] text-muted-foreground">No other pages found in this site's menu.</p>}
    </div>
  )
}
