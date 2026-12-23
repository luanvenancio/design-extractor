// THROWAWAY: the details panel, fourth round (sections on demand, refined).
//
// Built from a few parts that are used everywhere, so the care put into one reaches all:
//   Text    three sizes: title 17, body 13, small 12. Sentence case, Geist. Mono only for hex.
//   Block   one label, then its content. Space separates blocks; no rules.
//   Thumb   one picture with a caption: sections, versions, saved pages.
//   Notice  one way to say something is off, what it means and what to do.
//   Copied  the thing clicked says it was copied, in its own place.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Copy, Ellipsis, ExternalLink, Files, GitCompare, Images, List, Maximize2, PenLine, RotateCw, Trash2, X } from "lucide-react"

import type { PanelProps } from "../../src/components/CapturePanel"
import { SendToAI } from "../../src/components/SendToAI"
import { SitePages } from "../../src/components/SitePages"
import { changeLines, CompareDialog, DeleteDialog, versionDate } from "../../src/components/VersionHistory"
import { Button } from "../../src/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../../src/components/ui/dialog"
import { Kbd } from "../../src/components/ui/kbd"
import { Popover, PopoverContent, PopoverTrigger } from "../../src/components/ui/popover"
import { ScrollArea } from "../../src/components/ui/scroll-area"
import { OnPicture, SiteFacts, type DataLayout } from "./data"
import { fetchDetail, fetchHistory, fetchSitePages, hostOf, imageBase, saveNote, screenshotUrl, titleOf, type Capture, type CaptureDetail, type History, type HistoryVersion, type PaletteColor, type SitePages as Pages } from "../../src/lib/api"

export type Section = { top: number; height: number; kind: "hero" | "footer" | null; text: string }
// what the server already sends and the panel's type leaves out
type More = Omit<CaptureDetail, "signals"> & { seoDescription?: string | null; signals: (NonNullable<CaptureDetail["signals"]> & { bodySize?: number; headingSize?: number | null }) | null }

const PAGE_W = 1280
const ring = "outline-none focus-visible:ring-2 focus-visible:ring-ring"
/** A 1 px inner outline, so a dark picture keeps its edge on the dark panel. */
const edge = "outline-1 -outline-offset-1 outline-white/10"
/** Answers the press at once. */
const press = "transition-transform duration-[140ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.96] motion-reduce:transition-none"
/** Anything floating on the screenshot. */
const float = "border border-transparent bg-[rgba(20,20,20,0.9)] shadow-[0_0_0_1px_rgba(255,255,255,0.14),0_4px_16px_rgba(0,0,0,0.4)]"
const small = "text-xs text-muted-foreground"
const link = `rounded text-foreground underline decoration-white/30 underline-offset-4 hover:decoration-white ${ring}`

/** Copies, and says so for a moment where the click was. */
function useCopied() {
  const [copied, setCopied] = useState("")
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {})
    clearTimeout(timer.current)
    setCopied(text)
    timer.current = window.setTimeout(() => setCopied(""), 1400)
  }
  return [copied, copy] as const
}

// ---------- the parts ----------

/** The theme's scrollbar, there only while something is scrolling (Radix: type="scroll"). */
const scrolls = { type: "scroll", scrollHideDelay: 500 } as const
const onPanel = "[&_[data-slot=scroll-area-thumb]]:bg-white/25"
const onShot = "[&_[data-slot=scroll-area-thumb]]:bg-black/60 [&_[data-slot=scroll-area-thumb]]:shadow-[0_0_0_1px_rgba(255,255,255,0.45)]"

/** A row of thumbnails. The wheel moves it sideways. */
function Row({ children }: { children: ReactNode }) {
  return (
    <ScrollArea {...scrolls} orientation="both" className={"-mx-1 " + onPanel} viewportProps={{ onWheel: (e) => (e.currentTarget.scrollLeft += e.deltaY) }}>
      <ul className="flex gap-0.5 pb-2.5">{children}</ul>
    </ScrollArea>
  )
}

function Block({ label, aside, children }: { label: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex min-h-5 items-center justify-between gap-3">
        <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** A picture and what it is. Ten px outside, six inside, four between: the corners stay concentric. */
function Thumb({ src, caption, detail, current, onClick, title, className = "", tall }: { src: string; caption?: string; detail?: string; current?: boolean; onClick: () => void; title?: string; className?: string; tall?: boolean }) {
  return (
    <button aria-current={current} aria-label={title ?? caption} title={title} onClick={onClick} className={`block shrink-0 rounded-[10px] p-1 text-left hover:bg-white/6 aria-[current=true]:bg-white/10 ${press} ${ring} ${className}`}>
      <img src={src} alt="" loading="lazy" className={`block w-full rounded-[6px] object-cover object-top ${tall ? "h-20" : "h-14"} ${edge}`} />
      {caption && <span className="mt-1.5 line-clamp-2 px-0.5 text-xs leading-4">{caption}</span>}
      {detail && <span className={small + " line-clamp-2 px-0.5 leading-4"}>{detail}</span>}
    </button>
  )
}

/** What is off, in one sentence, with what to do about it. */
function Notice({ children, action, onAction }: { children: ReactNode; action?: string; onAction?: () => void }) {
  return (
    <div role="status" className="flex items-start gap-2 text-[13px] leading-5">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 text-pretty">{children}</p>
      {action && (
        <button onClick={onAction} className={"shrink-0 " + link}>
          {action}
        </button>
      )}
    </div>
  )
}

/** The server's reason codes, as what they mean for the reader. */
const SAY: Record<string, string> = {
  network_never_idle: "The page was still loading, so parts may be missing.",
  screenshot_truncated: "A very long page. The picture stops at 10,000 px.",
  blank_screenshot: "The picture is almost one colour, so the page may not have drawn.",
  bot_challenge: "A bot check appeared instead of the page.",
  no_title: "The page has no title.",
}
const say = (r: { code: string; text: string }) => SAY[r.code] ?? (r.code.startsWith("http_") ? `The server answered ${r.code.slice(5)}.` : r.text + ".")

// ---------- the screenshot and its sections ----------

/** What the part says first. Empty when it says nothing: the picture then speaks for itself. */
const nameOf = (s: Section) => (s.kind === "hero" ? "Hero" : s.kind === "footer" ? "Footer" : s.text.split(/[.!?|]/)[0]!.split(/\s+/).filter(Boolean).slice(0, 5).join(" "))

function SectionList({ id, sections, current, onGo, className }: { id: string; sections: Section[]; current: number; onGo: (i: number) => void; className: string }) {
  const list = useRef<HTMLDivElement>(null)
  // keep the current one in view, without moving anything outside the list
  useEffect(() => {
    const box = list.current
    const el = box?.querySelectorAll("button")[current]
    if (box && el && (el.offsetTop < box.scrollTop || el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = el.offsetTop - 4
  }, [current])
  return (
    <ScrollArea {...scrolls} viewportRef={list} className={onPanel + " " + className} viewportProps={{ className: "overscroll-contain [&>div]:block!" }}>
      <div className="flex flex-col gap-0.5 p-1">
      {sections.map((s, i) => (
        <Thumb key={i} src={`/api/captures/${id}/sections/${i}`} caption={nameOf(s)} title={nameOf(s) || `Section ${i + 1}`} current={current === i} onClick={() => onGo(i)} />
      ))}
      </div>
    </ScrollArea>
  )
}

function OnDemand({ id, sections, current, onGo, startOpen }: { id: string; sections: Section[]; current: number; onGo: (i: number) => void; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const name = sections[current] ? nameOf(sections[current]) : ""
  useEffect(() => {
    if (!open) return
    // Escape closes the list first, not the whole panel
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener("keydown", key, true)
    return () => window.removeEventListener("keydown", key, true)
  }, [open])
  return (
    <>
      {/* it comes from the edge it sits on; leaving is quicker than arriving */}
      <nav aria-label="Sections of the page" inert={!open} className={`absolute inset-y-0 left-0 flex w-[136px] flex-col bg-[rgba(20,20,20,0.96)] pb-11 shadow-[1px_0_0_rgba(255,255,255,0.12)] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:translate-x-0 ${open ? "translate-x-0 opacity-100 transition-[translate,opacity] duration-200" : "pointer-events-none -translate-x-4 opacity-0 transition-[translate,opacity] duration-[120ms]"}`}>
        <SectionList id={id} sections={sections} current={open ? current : -1} onGo={onGo} className="min-h-0 flex-1" />
      </nav>
      <button aria-expanded={open} data-sections onClick={() => setOpen((o) => !o)} className={`absolute bottom-2 left-2 flex h-8 max-w-[60%] items-center gap-2 rounded-[10px] px-2.5 text-xs font-medium ${float} ${press} ${ring}`}>
        {open ? <X aria-hidden className="size-3.5" /> : <List aria-hidden className="size-3.5" />}
        <span className="truncate">{open ? "Close" : name || "Sections"}</span>
        {!open && (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {current + 1} of {sections.length}
          </span>
        )}
      </button>
    </>
  )
}

function Shot({ id, url, height, scroller, onScrollTop, mark, outline, onClick, className, inner }: { id: string; url: string; height: number; scroller: RefObject<HTMLDivElement | null>; onScrollTop: (top: number, seen: number) => void; mark?: PaletteColor | null; outline?: Section | undefined; onClick?: () => void; className: string; inner?: string }) {
  const sheet = useRef<HTMLDivElement>(null)
  const report = () => {
    const el = scroller.current
    if (el && sheet.current && height) onScrollTop((el.scrollTop / sheet.current.offsetHeight) * height, (el.clientHeight / sheet.current.offsetHeight) * height)
  }
  const go = () => {
    const el = scroller.current
    if (outline && el && sheet.current && height) el.scrollTop = Math.max(0, (outline.top / height) * sheet.current.offsetHeight - 16)
  }
  useEffect(go, [outline, height])
  // a palette colour sits on the card picture: the top of the page, at most 1.7 times as tall as wide
  const markY = mark && height ? (mark.y * Math.min(height, PAGE_W * 1.7)) / height : 0
  useEffect(() => {
    const el = scroller.current
    if (!mark || !el || !sheet.current) return
    const y = markY * sheet.current.offsetHeight
    if (y < el.scrollTop + 24 || y > el.scrollTop + el.clientHeight - 24) el.scrollTop = y - el.clientHeight / 2
  }, [mark?.hex])
  return (
    <ScrollArea {...scrolls} viewportRef={scroller} viewportProps={{ onScroll: report, onClick, className: "overscroll-contain [&>div]:block!" }} className={`min-h-0 bg-card ${onShot} ${className}${onClick ? " cursor-zoom-in" : ""}`}>
      <div ref={sheet} className={"relative " + (inner ?? "")}>
        <img key={id} src={screenshotUrl(id)} alt={`Full-page screenshot of ${hostOf(url)}`} onLoad={() => (go(), report())} className="block w-full" />
        {mark && !!height && (
          <span className={"g-mark in" + (mark.x > 0.6 ? " flip" : "")} style={{ left: `${mark.x * 100}%`, top: `${markY * 100}%` }}>
            <i style={{ background: mark.hex }} />
            <span className="font-mono" style={{ fontSize: 12 }}>{mark.hex}</span>
          </span>
        )}
        {outline && !!height && <span aria-hidden className="pointer-events-none absolute inset-x-0 border-2 border-ring" style={{ top: `${(outline.top / height) * 100}%`, height: `${(outline.height / height) * 100}%` }} />}
      </div>
    </ScrollArea>
  )
}

// ---------- versions ----------

const plain = (f: string | null) => (f ?? "").replace(/[\s-]+(var|variable|vf)$/i, "").toLowerCase()
/** A change you could see: not the same page read again, or a font that only lost "Variable" in its name. */
const visible = (v: HistoryVersion) => {
  const c = v.changes
  if (!c || c.same) return false
  return c.palette.added.length + c.palette.removed.length >= 2 || c.fonts.some((f) => plain(f.from) !== plain(f.to)) || (!!c.pageHeight && Math.abs(c.pageHeight.to - c.pageHeight.from) / c.pageHeight.from > 0.1)
}
const day = (t: number) => versionDate(t).replace(/ \d{4},/, ",")

/** The date is the way into the other captures: nothing about them takes room until asked for. */
function VersionDate({ history, viewing, date, onView, onCompare }: { history: History | null; viewing: string; date: number; onView: (id: string) => void; onCompare: () => void }) {
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const label = versionDate(date).split(",")[0]
  if (!history || history.count < 2) return <span className="shrink-0 tabular-nums">{label}</span>
  const list = history.versions
  // the latest, the first, the one in view and each that looks different
  const shown = all ? list : list.filter((v, i) => i === 0 || i === list.length - 1 || v.id === viewing || visible(v))
  const hidden = list.length - shown.length
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button aria-label={`Versions, showing ${label}`} className={`flex shrink-0 items-center gap-1 rounded tabular-nums hover:text-foreground ${press} ${ring}`}>
          {label}
          <ChevronDown aria-hidden className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-0 rounded-[14px] p-1">
        <ScrollArea {...scrolls} className={onPanel} viewportProps={{ className: "max-h-64 overscroll-contain [&>div]:block!" }}>
          {shown.map((v) => (
            <button key={v.id} aria-current={viewing === v.id} onClick={() => (onView(v.id), setOpen(false))} className={`flex w-full items-center gap-2.5 rounded-[10px] p-1 text-left hover:bg-white/6 aria-[current=true]:bg-white/10 ${ring}`}>
              <img src={`${imageBase(v.id)}?w=120`} alt="" loading="lazy" className={`h-10 w-14 shrink-0 rounded-[6px] object-cover object-top ${edge}`} />
              <span className="min-w-0">
                <span className="block text-[13px] tabular-nums">{day(v.capturedAt)}</span>
                <span className={small + " block truncate"}>{!v.changes ? "First capture" : visible(v) ? changeLines(v.changes)[0] : "Looks the same"}</span>
              </span>
            </button>
          ))}
        </ScrollArea>
        <div className="mt-1 flex items-center gap-1 border-t pt-1">
          {(hidden > 0 || all) && (
            <Button variant="ghost" size="xs" className={press} onClick={() => setAll((a) => !a)}>
              {all ? "Fewer" : `${hidden} more`}
            </Button>
          )}
          <Button variant="ghost" size="xs" className={"ml-auto " + press} onClick={() => (setOpen(false), onCompare())}>
            <GitCompare /> Compare
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

// ---------- the note ----------

/** Why the site is kept. It reads as the user's own words, and becomes a field only while it is written. */
function Note({ id, url, note }: { id: string; url: string; note: string }) {
  const [saved, setSaved] = useState(note)
  const [text, setText] = useState(note)
  const [editing, setEditing] = useState(false)
  const [failed, setFailed] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = field.current
    if (!editing || !el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [editing])
  const save = (next: string) => saveNote(id, url, next).then(() => setFailed(false), () => setFailed(true))
  const done = () => {
    setEditing(false)
    const next = text.trim()
    if (next === saved) return
    setSaved(next)
    void save(next)
  }
  if (editing)
    return (
      <div>
        <textarea
          ref={field}
          aria-label="Note"
          value={text}
          maxLength={2000}
          placeholder="What does this page solve? What would you take from it?"
          onChange={(e) => setText(e.target.value)}
          onBlur={done}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur()
            if (e.key === "Escape") {
              e.stopPropagation()
              setText(saved)
              setEditing(false)
            }
          }}
          className={`field-sizing-content block min-h-16 w-full resize-none rounded-[10px] border border-input bg-card px-3 py-2 text-[13px] leading-5 ${ring}`}
        />
        <p className={small + " mt-1"}>Ctrl+Enter saves, Esc cancels</p>
      </div>
    )
  return (
    <div className="flex flex-col gap-2">
      <button onClick={() => setEditing(true)} className={`group flex w-full items-start gap-2.5 rounded-[10px] px-3 py-2.5 text-left text-[13px] leading-5 ${press} ${ring} ${saved ? "bg-card" : "border border-dashed border-white/15 text-muted-foreground hover:text-foreground"}`}>
        <PenLine aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
        <span className="min-w-0 flex-1 text-pretty whitespace-pre-wrap [overflow-wrap:anywhere]">{saved || "Why keep this one?"}</span>
      </button>
      {failed && (
        <Notice action="Try again" onAction={() => void save(saved)}>
          Your note was not saved. Check that the server is running.
        </Notice>
      )}
    </div>
  )
}

// ---------- the panel ----------

export function Panel(p: PanelProps & { data: DataLayout; sections: Record<string, Section[]> }) {
  const base = p.item as Capture
  const [viewId, setViewId] = useState(base.id)
  const [d, setD] = useState<More | null>(null)
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [history, setHistory] = useState<History | null>(null)
  const [pages, setPages] = useState<Pages | null>(null)
  const [asking, setAsking] = useState<"compare" | "delete" | "pages" | null>(null)
  const [menu, setMenu] = useState(false)
  const [full, setFull] = useState(false)
  const [hot, setHot] = useState<PaletteColor | null>(null)
  const [seen, setSeen] = useState({ top: 0, height: 0 })
  const [copied, copy] = useCopied()
  const picture = useRef<HTMLDivElement>(null)
  const reader = useRef<HTMLDivElement>(null)
  // in the lab nothing is sent
  const [again, setAgain] = useState(false)
  useEffect(() => {
    setFailed(false)
    fetchDetail(viewId).then((x) => setD(x as unknown as More), () => setFailed(true))
  }, [viewId, tries])
  useEffect(() => {
    fetchHistory(base.id).then(setHistory, () => {})
    fetchSitePages(base.id).then(setPages, () => {})
  }, [base.id])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA/.test(document.activeElement?.tagName ?? "") || document.querySelector("[role=dialog]")) return
      if (e.key === "Escape") setFull(false)
      if (e.key === " " && !/BUTTON|A|SUMMARY/.test(document.activeElement?.tagName ?? "")) {
        e.preventDefault()
        setFull((f) => !f)
      }
    }
    document.addEventListener("keydown", key)
    return () => document.removeEventListener("keydown", key)
  }, [])

  const height = d ? d.screenshot.height / (d.screenshot.width / PAGE_W) : 0
  const all = p.sections[viewId] ?? []
  // only where there is something to move between: a few parts, on a page longer than a screen and a half
  const sections = all.length >= 3 && height >= 1620 ? all : []
  const line = seen.top + seen.height / 3
  const current = sections.reduce((found, s, i) => (s.top <= line ? i : found), 0)
  const fromSearch = p.section?.captureId === viewId ? all[p.section.index] : undefined
  const goTo = (i: number) => {
    const el = full ? reader.current : picture.current
    const sheet = el?.querySelector("img")?.parentElement
    if (el && sheet) el.scrollTo({ top: Math.max(0, (sections[i]!.top / height) * sheet.offsetHeight - 12), behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  }
  const status = d?.status ?? base.status
  // a missing heading is said where the fonts are, not here
  const gaps = d?.reasons.filter((r) => r.code !== "no_h1") ?? []
  const address = base.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")
  const recapture = () => setAgain(true)
  const busy = p.capturing || again

  const facts = { colors: d?.palette?.colors ?? [], signals: d?.signals ?? null }
  const onHot = (hex: string | null) => setHot(d?.palette?.colors.find((c) => c.hex === hex) ?? null)

  const items = [
    { icon: Copy, label: "Copy address", hint: "", run: () => copy(base.url) },
    { icon: Files, label: "Pages of this site…", hint: pages ? (pages.links === "unread" ? "Menu not read yet" : `${pages.saved.length} saved, ${pages.candidates.length} more on its menu`) : "", run: () => setAsking("pages") },
    { icon: RotateCw, label: "Capture again", hint: "Adds a version if the page changed", run: recapture },
    { icon: Trash2, label: history && history.count > 1 ? "Delete this version…" : "Delete capture…", hint: "Cannot be undone", run: () => setAsking("delete") },
  ]

  return (
    <aside aria-label="Capture details" className="relative flex h-full w-[520px] shrink-0 flex-col border-l bg-background">
      {full && (
        <div className="fixed inset-y-0 right-[520px] left-0 z-20 flex flex-col bg-background pl-52">
          <Button variant="ghost" size="sm" className="m-2 self-start" onClick={() => setFull(false)}>
            <ChevronLeft /> Back to canvas <Kbd>Esc</Kbd>
          </Button>
          <div className="flex min-h-0 flex-1 border-t">
            {sections.length > 0 && <SectionList id={viewId} sections={sections} current={current} onGo={goTo} className="w-[136px] shrink-0 border-r" />}
            <Shot id={viewId} url={base.url} height={height} scroller={reader} onScrollTop={(top, h) => setSeen({ top, height: h })} outline={fromSearch} className="flex-1" inner="mx-auto max-w-[1280px] my-6" />
          </div>
        </div>
      )}

      <div className="flex min-h-11 shrink-0 items-center gap-0.5 border-b pr-2 pl-4">
        <span className={small + " mr-auto tabular-nums"}>{p.position}</span>
        <Button variant="ghost" size="icon-sm" className={press} aria-label="Previous capture" title="Previous (Left arrow)" onClick={() => p.onStep(-1)}>
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon-sm" className={press} aria-label="Next capture" title="Next (Right arrow)" onClick={() => p.onStep(1)}>
          <ChevronRight />
        </Button>
        <Popover open={menu} onOpenChange={setMenu}>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon-sm" className={press} aria-label="More">
              <Ellipsis />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 gap-0 rounded-[14px] p-1">
            {items.map((m) => (
              <Button key={m.label} variant="ghost" size="sm" className={`h-auto min-h-10 justify-start gap-2.5 rounded-[10px] py-1.5 text-left ${press}`} onClick={() => (setMenu(false), m.run())}>
                <m.icon />
                <span>
                  {m.label}
                  {m.hint && <span className={small + " block font-normal"}>{m.hint}</span>}
                </span>
              </Button>
            ))}
          </PopoverContent>
        </Popover>
        <Button variant="ghost" size="icon-sm" className={press} aria-label="Close details" onClick={p.onClose}>
          <X />
        </Button>
      </div>

      <div className="relative flex h-[46vh] shrink-0 border-b bg-card">
        <Shot id={viewId} url={base.url} height={height} scroller={picture} onScrollTop={(top, h) => setSeen({ top, height: h })} mark={hot} outline={fromSearch} onClick={() => setFull(true)} className="flex-1" />
        <button onClick={() => setFull(true)} title="View the full page (Space)" aria-label="View the full page" className={`absolute top-2 right-2 grid size-8 place-items-center rounded-[10px] ${float} ${press} ${ring}`}>
          <Maximize2 aria-hidden className="size-3.5" />
        </button>
        {p.data === "picture" && d && status !== "blocked" && <OnPicture key={"values-" + d.id} data={facts} copier={[copied, copy]} onHot={onHot} />}
        {sections.length > 0 && <OnDemand key={"sections-" + viewId} id={viewId} sections={sections} current={current} onGo={goTo} startOpen={!!fromSearch} />}
      </div>

      <ScrollArea {...scrolls} className={"min-h-0 flex-1 " + onPanel} viewportProps={{ className: "overscroll-contain [&>div]:block!", "data-values": true }}>
      <div className="flex flex-col gap-6 p-4 pb-16">
        {/* what it is, then anything wrong with it, then what to do with it */}
        <div className="flex flex-col gap-3">
          <header>
            <h2 className="line-clamp-2 text-[17px] leading-6 font-semibold tracking-tight text-balance">{titleOf({ ...base, title: d?.title ?? base.title })}</h2>
            <p className={small + " mt-1 flex min-w-0 items-center gap-2"}>
              <a href={base.url} target="_blank" rel="noreferrer" title="Open the site" className={`flex min-w-0 items-center gap-1 rounded hover:text-foreground ${ring}`}>
                <span className="truncate">{address}</span>
                <ExternalLink aria-hidden className="size-3 shrink-0" />
              </a>
              <span aria-hidden>·</span>
              <VersionDate history={history} viewing={viewId} date={d?.capturedAt ?? base.capturedAt} onView={setViewId} onCompare={() => setAsking("compare")} />
              {copied === base.url && <span className="shrink-0">Address copied</span>}
            </p>
          </header>
          {busy && <Notice>Capturing it again. It is kept only if the page changed.</Notice>}
          {status === "blocked" ? (
            <Notice action={busy ? undefined : "Capture again"} onAction={recapture}>
              The site blocked this capture. You are looking at its block page.
            </Notice>
          ) : (
            gaps.length > 0 && (
              <Notice action={busy ? undefined : "Capture again"} onAction={recapture}>
                {gaps.map(say).join(" ")}
              </Notice>
            )
          )}
          {!d && !failed && <p className={small}>Reading the capture…</p>}
          {!d && failed && (
            <Notice action="Try again" onAction={() => setTries((t) => t + 1)}>
              The capture could not be read. Check that the server is running.
            </Notice>
          )}
          <div className="flex gap-2">
            {d && (
              <span className="contents [&>button]:h-10 [&>button]:flex-1 [&>button]:rounded-[10px] [&>button]:!bg-primary [&>button]:!text-primary-foreground [&>button]:transition-transform [&>button]:active:scale-[0.96]">
                <SendToAI c={d as unknown as CaptureDetail} />
              </span>
            )}
            <Button variant="ghost" size="sm" className={`h-10 flex-1 gap-2 rounded-[10px] bg-white/6 hover:bg-white/10 ${press}`} onClick={() => p.onSimilar(viewId, hostOf(base.url))}>
              <Images /> Find similar
            </Button>
          </div>
        </div>

        {d && <Note key={d.id} id={d.id} url={d.url} note={d.note} />}

        {/* a block page's colours and fonts are not the site's */}
        {d && status !== "blocked" && (p.data !== "picture" || d.signals?.bodySize === undefined) && (
          <div className="flex flex-col gap-3">
            {p.data !== "picture" && <SiteFacts key={d.id} layout={p.data} data={facts} copier={[copied, copy]} onHot={onHot} />}
            {d.signals && d.signals.bodySize === undefined && (
              <Notice action="Capture again" onAction={recapture}>
                These fonts come from an old reading and are often wrong.
              </Notice>
            )}
          </div>
        )}

        {!!pages?.saved.length && (
          <Block label="Also saved from this site">
            <Row>
              {pages.saved.map((s) => (
                <li key={s.id} className="w-28 shrink-0">
                  <Thumb className="w-full" src={`${imageBase(s.id)}?w=240`} caption={s.title || s.url} title={s.title} onClick={() => p.onOpenPage!(s.id)} />
                </li>
              ))}
            </Row>
          </Block>
        )}
      </div>
      </ScrollArea>

      {asking === "compare" && history && <CompareDialog history={history} initial={viewId} onClose={() => setAsking(null)} />}
      {asking === "delete" && <DeleteDialog version={{ capturedAt: d?.capturedAt ?? base.capturedAt }} count={history?.count ?? 1} onCancel={() => setAsking(null)} onConfirm={() => setAsking(null)} />}
      {asking === "pages" && (
        <Dialog open onOpenChange={(o) => !o && setAsking(null)}>
          <DialogContent className="max-h-[80vh] overflow-y-auto overscroll-contain sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Pages of {hostOf(base.url)}</DialogTitle>
            </DialogHeader>
            <SitePages item={base} refreshKey="" onOpen={p.onOpenPage!} onAdd={p.onAddPages!} wrap={(b) => <>{b}</>} />
          </DialogContent>
        </Dialog>
      )}
    </aside>
  )
}
