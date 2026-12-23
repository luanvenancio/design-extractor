// Capture details (layout D, decided 10 Oct 2026).
//
// A 520 px panel: the page's picture on top, staying put, and one column of values under it.
// "View full page" (Space, or a click on the picture) lays the whole screenshot over the
// canvas beside the values; Escape gives the canvas back. Gaps in a capture are said under
// the title, because most real captures have at least one.
//
// Text here is never the "faint" gray: at 3.7:1 on the background it is too weak for labels
// and numbers that have to be read. Secondary text is the muted gray (7.1:1).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { ChevronLeft, ChevronRight, Copy, Images, Maximize2, Minimize2, RotateCw, Trash2, X } from "lucide-react"
import { toast } from "sonner"

import { SendToAI } from "@/components/SendToAI"
import { SitePages } from "@/components/SitePages"
import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Textarea } from "@/components/ui/textarea"
import { CompareDialog, DeleteDialog, VersionList, versionDate } from "@/components/VersionHistory"
import { PAGE_WIDTH, type SectionHit, cachedDetail, fetchDetail, fetchHistory, hostOf, imageBase, recapture, removeCapture, saveNote, screenshotUrl, titleOf, type Capture, type CaptureDetail, type Failure, type History, type PaletteColor } from "@/lib/api"
import { arrive, calm, soften } from "@/lib/open-motion"

const SCREEN = 1080 // the height of the window the capture browser used
const MAX_RATIO = 1.7 // a card shows the top of the page, at most this many times as tall as wide
const fmt = (n: number) => Math.round(n).toLocaleString("en-US")
const px = (n: number) => `${fmt(n)} px` // the number and its unit stay on one line
const fmtDate = (t: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(t)
const FLAG: Record<string, string> = { partial: "Partial", blocked: "Blocked" } // the words the cards use
const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-ring"
const swatch = "size-[18px] shrink-0 rounded shadow-[0_0_0_1px_rgba(255,255,255,0.14)]"

function copy(text: string, what = text) {
  navigator.clipboard?.writeText(text).catch(() => {})
  toast(`Copied ${what}`)
}

/** A value that is copied when clicked. */
function Val({ text, mono }: { text: string; mono?: boolean }) {
  return (
    <button title="Copy" aria-label={`Copy ${text}`} onClick={() => copy(text)} className={`-mx-1 rounded px-1 text-left [overflow-wrap:anywhere] hover:bg-secondary ${focusRing} ${mono ? "font-mono text-xs" : ""}`}>
      {text}
    </button>
  )
}

function Rows({ rows }: { rows: [string, ReactNode, ReactNode?][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,112px)_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
      {rows.map(([k, v, extra]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="tabular-nums [overflow-wrap:anywhere]">
            {v}
            {extra && <span className="ml-2 text-xs text-muted-foreground">{extra}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** A gap in the capture, said where it matters. Pattern and words, no hue. */
function Gap({ children }: { children: ReactNode }) {
  return <p className="mt-2.5 border-s border-dashed border-muted-foreground ps-2.5 text-xs text-pretty text-muted-foreground">{children}</p>
}

function Sec({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-6">
      <div className="mb-2 flex min-h-6 items-center">
        <h3 className="text-[13px] font-medium">{title}</h3>
        {action && <span className="ml-auto flex">{action}</span>}
      </div>
      {children}
    </section>
  )
}

// ---------- the screenshot ----------

/** Where on the whole page a palette colour sits: the server gives it on the card picture (the top of the page). */
const markAt = (c: { width: number; height: number }, p: PaletteColor) => {
  const top = Math.min(c.height, c.width * MAX_RATIO)
  return { x: p.x, y: (p.y * top) / c.height }
}

/** The whole page, with a labelled sample where a palette colour was found. */
function Shot({ item, detail, marks, sheet, onOpen, section }: { item: Capture; detail: CaptureDetail | null; marks: PaletteColor[]; sheet: RefObject<HTMLDivElement | null>; onOpen?: () => void; section?: SectionHit | undefined }) {
  const shape = detail?.screenshot ?? { width: item.width, height: item.height }
  return (
    <div ref={sheet} onClick={onOpen} className={"relative w-full overflow-hidden bg-card" + (onOpen ? " cursor-zoom-in" : "")} style={{ aspectRatio: `${shape.width} / ${shape.height}` }}>
      {/* the picture the canvas already holds (the browser has it cached) is there from the first frame; the full screenshot replaces it */}
      <img aria-hidden src={`${imageBase(item.id)}?w=480`} alt="" className="absolute inset-x-0 top-0 block w-full" />
      <img key={item.id} src={screenshotUrl(item.id)} alt={`Full-page screenshot of ${hostOf(item.url)}`} decoding="async" className="absolute inset-0 size-full" />
      {/* the part a search found */}
      {section && <span aria-hidden className="pointer-events-none absolute inset-x-0 border-2 border-ring" style={{ top: `${((section.top * shape.width) / PAGE_WIDTH / shape.height) * 100}%`, height: `${((section.height * shape.width) / PAGE_WIDTH / shape.height) * 100}%` }} />}
      {marks.map((m) => {
        const at = markAt(shape, m)
        return (
          <span key={m.hex} className={"g-mark in" + (at.x > 0.6 ? " flip" : "")} style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}>
            <i style={{ background: m.hex }} />
            <span className="font-mono" style={{ fontSize: 12 }}>
              {m.hex}
            </span>
          </span>
        )
      })}
    </div>
  )
}

/** Scrolls the page. A colour pointed at in the palette is brought into view. */
function ShotScroller({ item, detail, hot, all, tabStop, className, viewportClassName, onOpen, children, section }: { section?: SectionHit | undefined; item: Capture; detail: CaptureDetail | null; hot: string | null; all: boolean; tabStop: boolean; className: string; viewportClassName?: string; onOpen?: () => void; children?: (shot: ReactNode) => ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const colors = detail?.palette?.colors ?? []
  const shownId = useRef(item.id)
  useEffect(() => {
    if (shownId.current !== item.id) void scroller.current?.scrollTo({ top: 0 })
    shownId.current = item.id
  }, [item.id])
  // opened from a search: start at the part that was found
  useEffect(() => {
    const s = scroller.current
    const el = sheet.current
    if (section && s && el) s.scrollTo({ top: Math.max(0, (section.top * el.offsetWidth) / PAGE_WIDTH - 24) })
  }, [item.id, section])
  useEffect(() => {
    const m = colors.find((o) => o.hex === hot)
    if (!m || !detail) return
    // not on every swatch the pointer crosses on its way somewhere else
    const t = window.setTimeout(() => {
      const s = scroller.current
      const el = sheet.current
      if (!s || !el) return
      const y = el.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop + markAt(detail.screenshot, m).y * el.offsetHeight
      if (y < s.scrollTop + 28 || y > s.scrollTop + s.clientHeight - 28) s.scrollTo({ top: y - s.clientHeight / 2, behavior: calm() ? "auto" : "smooth" })
    }, 140)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hot])
  const shot = <Shot section={section} item={item} detail={detail} sheet={sheet} onOpen={onOpen} marks={all ? colors : colors.filter((o) => o.hex === hot)} />
  return (
    // focusable, so the page can be scrolled with the keyboard
    <ScrollArea
      className={className}
      orientation="both"
      viewportRef={scroller}
      viewportProps={{ tabIndex: tabStop ? 0 : -1, role: "region", "aria-label": `Screenshot of ${hostOf(item.url)}, scrollable`, "data-shot-scroller": true, className: `${viewportClassName ?? ""} ${tabStop ? "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" : ""}` }}
    >
      {children ? children(shot) : shot}
    </ScrollArea>
  )
}

const shotGaps = (d: CaptureDetail | null) => {
  if (!d) return []
  const out: string[] = []
  const codes = d.reasons.map((r) => r.code)
  if (codes.includes("screenshot_truncated") && d.signals) out.push(`The screenshot stops at ${px(d.screenshot.height)}. The page is ${px(d.signals.pageHeight * d.screenshot.scale)} tall.`)
  if (codes.includes("blank_screenshot")) out.push("The screenshot is almost a single colour.")
  return out
}

// ---------- the note ----------

/** Why this site is kept. Saved on leaving the field, and when the panel moves on with it still focused. */
function Note({ detail }: { detail: CaptureDetail }) {
  const [text, setText] = useState(detail.note)
  const typed = useRef(text)
  typed.current = text
  const saved = useRef(detail.note)
  const save = () => {
    const note = typed.current.trim()
    const before = saved.current
    if (note === before) return
    saved.current = note
    saveNote(detail.id, detail.url, note).catch(() => {
      saved.current = before
      toast("Could not save the note. Is the server running?")
    })
  }
  const saveNow = useRef(save)
  saveNow.current = save
  useEffect(() => () => saveNow.current(), [])
  return (
    <Sec title="Note">
      <Textarea
        aria-label="Note"
        value={text}
        maxLength={2000}
        placeholder="What does this page solve? Why keep it?"
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur()
        }}
        className="min-h-16 text-[13px] md:text-[13px]"
      />
    </Sec>
  )
}

// ---------- the values ----------
//
// Kept, and what each is for: the title and address (which capture is this, go to the site);
// its state and gaps (can I trust what follows); the palette with shares (judge it against
// the page, copy a value); CSS colours only when they are a real colour; the two fonts and
// the size ratio (copy, compare); page height and content width (how the page is built);
// tags (find more like it).
// Dropped: the "Aa" drawing, elements, nesting and control counts, the generated description,
// the capture steps and duration, and notes that explain the prototype.

type HistoryProps = { history: History | null; onView: (id: string) => void; onCompare: () => void; onDelete: () => void }

function Essentials({ sets, item, detail, hot, onHot, onRecapture, onSimilar, capturing, versions, failed, onRetryDetail, sitePages }: { sets?: ReactNode; sitePages: ReactNode; capturing: boolean; item: Capture; detail: CaptureDetail | null; hot: string | null; onHot: (hex: string | null) => void; onRecapture: () => void; onSimilar: () => void; versions: HistoryProps; failed: boolean; onRetryDetail: () => void }) {
  const { history } = versions
  const at = history ? history.versions.findIndex((v) => v.id === item.id) : -1
  const before = at >= 0 ? history!.versions[at + 1] : undefined
  const s = detail?.signals ?? null
  const colors = detail?.palette?.colors ?? []
  const status = detail?.status ?? item.status
  const gaps = detail ? [...detail.reasons.filter((r) => !["screenshot_truncated", "blank_screenshot", "no_h1"].includes(r.code)).map((r) => r.text + "."), ...shotGaps(detail)] : []
  const declared = s ? (["Background", "Text"] as const).map((label, i) => [label, s.dominantColors[i]] as const).filter(([, v]) => v && !/rgba\(0, 0, 0, 0\)|transparent/.test(v)) : []
  const screens = s ? s.pageHeight / SCREEN : 0
  const width = s?.mainContentWidth || null
  const share = width && detail ? Math.min(1, width / (detail.screenshot.width / detail.screenshot.scale)) : 0
  const font = (f: { family: string | null; weight: number | null }) => (
    <>
      <Val text={f.family!} />
      {f.weight && <span className="ml-2 text-xs text-muted-foreground tabular-nums">{f.weight}</span>}
    </>
  )
  return (
    // one column, one grid: every label starts on the same edge and every value on the next
    <div className="p-4 pb-20">
      {/* focus comes here when another page of the site is opened from this panel */}
      <h2 data-panel-title tabIndex={-1} className={`-mx-1 rounded-sm px-1 text-base leading-snug font-semibold tracking-tight text-balance [overflow-wrap:anywhere] ${focusRing}`}>
        {titleOf(item)}
      </h2>
      <a href={item.url} target="_blank" rel="noreferrer" className={`mt-1 block rounded-sm text-[13px] text-muted-foreground underline decoration-border underline-offset-4 [overflow-wrap:anywhere] hover:text-foreground ${focusRing}`}>
        {item.url}
      </a>
      {/* capturing again sits with the date it would add to, and next to the gaps it could fix */}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
        {FLAG[status] && (
          <Badge variant="outline" className="font-medium text-foreground">
            {FLAG[status]}
          </Badge>
        )}
        <span>Captured {fmtDate(item.capturedAt)}</span>
        <Button variant="ghost" size="xs" className="-my-1 text-muted-foreground" disabled={capturing} onClick={onRecapture}>
          <RotateCw className={capturing ? "animate-spin" : undefined} /> {capturing ? "Capturing…" : "Capture again"}
        </Button>
        <Button variant="ghost" size="xs" className="-my-1 text-muted-foreground" onClick={versions.onDelete}>
          <Trash2 /> Delete
        </Button>
      </div>
      {sets}
      {at >= 0 && at < history!.versions.length - 1 && history!.versions[at]!.changes?.same && before && <Gap>Nothing changed since {versionDate(before.capturedAt)}.</Gap>}
      {status === "blocked" && <Gap>The site blocked the capture. This is its block page, so the values describe that page, not the site.</Gap>}
      {gaps.map((g) => (
        <Gap key={g}>{g}</Gap>
      ))}

      {!detail && !failed && <p className="mt-6 text-[13px] text-muted-foreground">Reading the capture…</p>}
      {!detail && failed && (
        <div className="mt-6 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <span>The capture could not be read. Is the server running?</span>
          <Button variant="outline" size="xs" onClick={onRetryDetail}>
            Try again
          </Button>
        </div>
      )}

      <Button variant="outline" size="sm" className="mt-3" onClick={onSimilar}>
        <Images /> More like this
      </Button>

      {detail && <Note key={detail.id} detail={detail} />}

      {colors.length > 0 && (
        <Sec
          title="Palette"
          action={
            <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => copy(colors.map((p) => p.hex).join("\n"), `${colors.length} colours`)}>
              <Copy /> Copy all
            </Button>
          }
        >
          <div aria-hidden className="flex h-9 overflow-hidden rounded-md shadow-[0_0_0_1px_rgba(255,255,255,0.09)]" onPointerLeave={() => onHot(null)}>
            {colors.map((p) => (
              <i key={p.hex} onPointerEnter={() => onHot(p.hex)} onClick={() => copy(p.hex)} className="h-full min-w-[3px]" style={{ background: p.hex, flex: `${p.share} 1 0` }} />
            ))}
          </div>
          <ul className="-mx-1 mt-1.5 grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-3" onPointerLeave={() => onHot(null)}>
            {colors.map((p) => (
              <li key={p.hex}>
                <button aria-label={`Copy ${p.hex}, ${(p.share * 100).toFixed(1)}% of the screenshot`} onClick={() => copy(p.hex)} onPointerEnter={() => onHot(p.hex)} onFocus={() => onHot(p.hex)} onBlur={() => onHot(null)} className={`flex min-h-7 w-full items-center gap-2 rounded px-1 text-[13px] hover:bg-secondary ${focusRing} ${hot === p.hex ? "bg-secondary" : ""}`}>
                  <i className={swatch} style={{ background: p.hex }} />
                  <span className="font-mono text-xs">{p.hex}</span>
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">{(p.share * 100).toFixed(p.share < 0.1 ? 1 : 0)}%</span>
                </button>
              </li>
            ))}
          </ul>
          {declared.length > 0 && (
            <dl className="mt-2.5 grid grid-cols-[minmax(0,112px)_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-[13px]">
              {declared.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">CSS {label.toLowerCase()}</dt>
                  <dd className="flex items-center gap-2">
                    <i className={swatch} style={{ background: value }} />
                    <Val text={value!} mono />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Sec>
      )}

      {s && (
        <>
          <Sec title="Type">
            <Rows
              rows={[
                ["Headings", s.headingFont.family ? font(s.headingFont) : <span className="text-muted-foreground">None found</span>],
                ["Body", s.bodyFont.family ? font(s.bodyFont) : <span className="text-muted-foreground">Not detected</span>],
                ...(s.headingFont.family ? ([["Heading size", `${s.typographyRatio}× body`]] as [string, ReactNode][]) : []),
              ]}
            />
          </Sec>

          <Sec title="Page">
            <Rows
              rows={[
                ["Height", px(s.pageHeight), screens >= 1.5 ? `${screens.toFixed(1)} screens` : "one screen"],
                ...(width ? ([["Content width", px(width), share >= 0.99 ? "full window" : `${Math.round(share * 100)}% of window`]] as [string, ReactNode, ReactNode][]) : []),
              ]}
            />
          </Sec>
        </>
      )}

      {sitePages}

      {history && history.count > 1 && (
        <Sec title={`History · ${history.count} versions`}>
          <VersionList history={history} viewing={item.id} onView={versions.onView} onCompare={versions.onCompare} />
        </Sec>
      )}

      {detail && detail.tags.length > 0 && (
        <Sec title="Tags">
          <ul className="flex flex-wrap gap-1.5">
            {detail.tags.map((t) => (
              <li key={t} className="flex">
                <Badge variant="outline" size="lg" radius="full" className="h-6 px-2.5 font-normal text-muted-foreground">
                  {t}
                </Badge>
              </li>
            ))}
          </ul>
        </Sec>
      )}
    </div>
  )
}

/** A capture that failed: nothing was saved, so there is only the reason and two ways on. */
function FailureDetail({ f, onRetry, onRemove }: { f: Failure; onRetry: () => void; onRemove: () => void }) {
  return (
    <>
      <div className="hatch h-52 border-b">
        <span>Failed</span>
      </div>
      <div className="p-4 pb-28">
        <h2 className="text-base font-semibold tracking-tight [overflow-wrap:anywhere]">{hostOf(f.url)}</h2>
        <span className="mt-1 block text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{f.url}</span>
        <div className="mt-3.5 rounded-md border border-input px-3 py-2.5 text-[13px]">
          <strong className="font-medium">This capture failed.</strong> {f.reason} Nothing was saved.
        </div>
        <div className="mt-3.5 flex gap-2">
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
          <Button variant="outline" size="sm" onClick={onRemove}>
            Remove
          </Button>
        </div>
        <Sec title="What happened">
          <Rows rows={[["Attempted", fmtDate(f.attemptedAt)], ["Error", f.errorType]]} />
        </Sec>
      </div>
    </>
  )
}

// ---------- the page, opened up over the canvas ----------

function Reader({ item, detail, hot, onClose }: { item: Capture; detail: CaptureDetail | null; hot: string | null; onClose: () => void }) {
  const [actual, setActual] = useState(false)
  const [all, setAll] = useState(false)
  const toggle = "text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground"
  const shape = detail?.screenshot ?? { width: item.width, height: item.height }
  return (
    // beside the values on a wide window; over everything on a narrow one, where there is no room for both
    <div data-reader className="absolute inset-y-0 right-(--values-w) z-20 flex w-[calc(100vw-var(--values-w))] flex-col bg-background max-lg:fixed max-lg:inset-0 max-lg:z-30 max-lg:w-auto">
      {/* a click here leaves the keys with the page, so it still scrolls with Page Down */}
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-1 border-b px-2 py-1.5" onMouseDown={(e) => e.preventDefault()}>
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onClose}>
          <ChevronLeft /> Back to canvas <Kbd className="ml-0.5">Esc</Kbd>
        </Button>
        <span className="ml-auto px-2 text-xs text-muted-foreground tabular-nums max-xl:hidden">
          {fmt(shape.width)} × {px(shape.height)}
        </span>
        <Button variant="ghost" size="sm" aria-pressed={all} className={toggle + " max-xl:ml-auto"} onClick={() => setAll((a) => !a)}>
          Colour positions
        </Button>
        <span role="group" aria-label="Size" className="mx-2 flex gap-0.5">
          <Button variant="ghost" size="sm" aria-pressed={!actual} className={toggle} onClick={() => setActual(false)}>
            Fit width
          </Button>
          <Button variant="ghost" size="sm" aria-pressed={actual} className={toggle} onClick={() => setActual(true)}>
            100%
          </Button>
        </span>
        <Button variant="ghost" size="sm" className="text-muted-foreground" asChild>
          <a href={screenshotUrl(item.id)} target="_blank" rel="noreferrer">
            Open screenshot file
          </a>
        </Button>
      </div>
      <ShotScroller item={item} detail={detail} hot={hot} all={all} tabStop={false} className="relative min-h-0 flex-1" viewportClassName={actual ? "" : "[&>div]:block!"}>
        {(shot) => (
          <div className="mx-auto p-6 max-sm:p-3" style={actual ? { width: shape.width + 48 } : { maxWidth: shape.width + 48 }}>
            <div data-grow className="overflow-hidden rounded-md shadow-[0_0_0_1px_rgba(255,255,255,0.09)]">
              {shot}
            </div>
            {shotGaps(detail).map((g) => (
              <Gap key={g}>{g}</Gap>
            ))}
          </div>
        )}
      </ShotScroller>
    </div>
  )
}

const PANEL_W = 520

function useWide() {
  const [wide, setWide] = useState(() => matchMedia("(min-width: 1024px)").matches)
  useEffect(() => {
    const q = matchMedia("(min-width: 1024px)")
    const on = () => setWide(q.matches)
    q.addEventListener("change", on)
    return () => q.removeEventListener("change", on)
  }, [])
  return wide
}

/** Says what a click on the picture does, on the picture: it opens the whole page over the canvas. */
function OpenHint({ onOpen }: { onOpen: () => void }) {
  return (
    <button onClick={onOpen} className={`absolute right-2 bottom-2 flex h-7 items-center gap-1.5 rounded-md bg-[rgba(20,20,20,0.86)] pr-1.5 pl-2 text-xs font-medium shadow-[0_0_0_1px_rgba(255,255,255,0.14)] hover:bg-[rgba(44,44,44,0.94)] ${focusRing}`}>
      <Maximize2 aria-hidden className="size-3.5" /> View full page <Kbd>Space</Kbd>
    </button>
  )
}

export type PanelProps = {
  item: Capture | Failure
  /** The sets this capture is in, shown under its date. */
  sets?: ReactNode
  position: string
  onClose: () => void
  onStep: (dir: 1 | -1) => void
  /** Gather the sites that look like this one; `name` labels the group. */
  onSimilar: (id: string, name: string) => void
  onRetry: (f: Failure) => void
  onRemove: (f: Failure) => void
  /** A capture was deleted from the library; `next` is the newest one left at its address, if any. */
  onRemoved: (id: string, next: string | null) => void
  /** A capture of this address is being made: the button says so. */
  capturing?: boolean
  /** Changes when the site's saved captures or open jobs do: its other pages are read again. */
  siteKey?: string
  /** Open another page of the site: select its card and fly to it. */
  onOpenPage?: (id: string) => void
  /** the part of the page a search found, shown when the panel opens */
  section?: SectionHit | undefined
  /** Capture these pages of the site. True when the links were taken (not while another paste is being sent). */
  onAddPages?: (urls: string[]) => Promise<boolean>
}

export function CapturePanel({ item, position, onClose, onStep, onSimilar, onRetry, onRemove, onRemoved, capturing = false, siteKey = "", onOpenPage, onAddPages, section, sets }: PanelProps) {
  const [open, setOpen] = useState(false)
  const [hot, setHot] = useState<string | null>(null)
  const aside = useRef<HTMLElement>(null)
  const openButton = useRef<HTMLButtonElement>(null)
  const wide = useWide()
  const base = item.kind === "capture" ? item : null
  const panelW = wide ? PANEL_W : 420

  // ---------- the versions of this address ----------
  // The panel shows the card's capture; choosing another version in the history shows that one here instead.
  const [viewId, setViewId] = useState<string | null>(null)
  const [history, setHistory] = useState<History | null>(null)
  const [reload, setReload] = useState(0)
  const [asking, setAsking] = useState<"compare" | "delete" | null>(null)
  useEffect(() => {
    setViewId(null)
    setAsking(null)
  }, [item.id])
  useEffect(() => {
    if (!base) return setHistory(null)
    let alive = true
    fetchHistory(base.id).then((h) => alive && setHistory(h), () => alive && setHistory(null))
    return () => {
      alive = false
    }
  }, [base?.id, base?.versions, reload]) // eslint-disable-line react-hooks/exhaustive-deps
  const mine = base && history?.versions.some((v) => v.id === base.id) ? history : null
  const viewing = viewId ? mine?.versions.find((v) => v.id === viewId) : undefined
  const c: Capture | null = base && viewing ? { ...base, id: viewing.id, title: viewing.title, capturedAt: viewing.capturedAt, status: viewing.status, width: viewing.width, height: viewing.height, scale: viewing.scale } : base

  const remove = async () => {
    if (!c || !base) return
    setAsking(null)
    try {
      await removeCapture(c.id)
    } catch (e) {
      return void toast(e instanceof Error ? e.message : "Could not delete it. Is the server running?")
    }
    const left = mine?.versions.filter((v) => v.id !== c.id) ?? []
    if (c.id === base.id) onRemoved(c.id, left[0]?.id ?? null)
    else {
      setViewId(null)
      setReload((n) => n + 1)
      onRemoved(c.id, null)
    }
  }

  // The values come a moment after the panel; stepping back to a capture already seen has them at once.
  const [fetched, setFetched] = useState<CaptureDetail | null>(null)
  const detail = c ? (cachedDetail(c.id) ?? (fetched?.id === c.id ? fetched : null)) : null
  const [failedId, setFailedId] = useState<string | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    if (!c || cachedDetail(c.id)) return
    let alive = true
    setFailedId(null)
    fetchDetail(c.id).then((d) => alive && setFetched(d), () => alive && setFailedId(c.id))
    return () => {
      alive = false
    }
  }, [c?.id, tries]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- going to the full page ----------
  // The page opens where the small picture was scrolled to, and zooms in over the canvas.
  const leaving = useRef<number | null>(null)
  const toggle = () => {
    const small = !open ? aside.current?.querySelector<HTMLElement>("[data-shot-scroller]") : null
    const sheet = small?.firstElementChild as HTMLElement | null
    leaving.current = small && sheet ? small.scrollTop / Math.max(1, sheet.offsetHeight) : null
    setOpen(!open)
  }
  const toggleNow = useRef(toggle)
  toggleNow.current = toggle
  useLayoutEffect(() => {
    const at = leaving.current
    leaving.current = null
    if (!open) return
    const reader = aside.current?.querySelector<HTMLElement>("[data-reader]")
    const view = reader?.querySelector<HTMLElement>("[data-shot-scroller]")
    const target = view?.querySelector<HTMLElement>("[data-grow]")
    if (view && target && at != null) view.scrollTop = at * target.offsetHeight
    if (!reader || calm()) return
    const anim = arrive(reader)
    return () => anim.cancel()
  }, [open])

  // as the details appear: settle the content
  useLayoutEffect(() => {
    if (calm() || !aside.current) return
    const anim = soften(aside.current)
    return () => anim.cancel()
  }, [])
  useEffect(() => setHot(null), [item.id])
  useEffect(() => {
    if (!open) return
    const el = aside.current
    // the canvas is covered: its controls must not take the Tab key from behind the page
    const canvas = el?.previousElementSibling as HTMLElement | null
    if (canvas) canvas.inert = true
    return () => {
      if (canvas) canvas.inert = false
      // the page that had the focus is gone; hand it to the button that brings it back
      if (!document.activeElement || document.activeElement === document.body) openButton.current?.focus({ preventScroll: true })
    }
  }, [open])
  // keys go to the page once it is open, so it scrolls with the arrows and Page Down
  useEffect(() => {
    if (open) aside.current?.querySelector<HTMLElement>("[data-reader] [data-shot-scroller]")?.focus({ preventScroll: true })
  }, [open, item.id])
  useEffect(() => {
    // ahead of the canvas's own keys: there Escape closes the details outright
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName ?? ""
      // a dialog over the details (Send to AI) has the keys
      if (/INPUT|TEXTAREA|SELECT/.test(tag) || document.querySelector("[role=dialog]")) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === "Escape" && open) {
        e.stopPropagation()
        setOpen(false)
      } else if (e.key === " " && c && (!/BUTTON|A|SUMMARY|VIDEO/.test(tag) || document.activeElement?.closest(".cv-node"))) {
        // (a card that was just clicked holds the focus; Space there opens it up too)
        e.preventDefault()
        toggleNow.current()
      }
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [open, c])

  const again = () => {
    if (!c) return
    recapture(c.id).then(
      () => toast("Capturing it again, on the card. It is kept as a new version only if the page changed considerably."),
      (e: Error) => toast(e.message || "Could not start the capture. Is the server running?")
    )
  }

  return (
    // the panel keeps its width when the page opens up, so the canvas underneath is not resized
    <aside ref={aside} aria-label="Capture details" data-open={open} style={{ width: wide ? panelW : undefined, "--values-w": `${panelW}px` } as React.CSSProperties} className="relative flex shrink-0 border-l bg-background max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-20 max-lg:w-full max-lg:max-w-[420px]">
      {open && c && <Reader item={c} detail={detail} hot={hot} onClose={() => setOpen(false)} />}
      <div data-values className="ml-auto flex min-h-0 w-(--values-w) max-w-full flex-col max-lg:w-full">
        <div className="flex min-h-11 shrink-0 items-center justify-between border-b pr-2 pl-4">
          <span className="text-xs text-muted-foreground tabular-nums">{position}</span>
          <span className="flex items-center gap-0.5">
            {detail && (
              <>
                <SendToAI c={detail} />
                <span aria-hidden className="mx-1.5 h-4 w-px bg-border" />
              </>
            )}
            <Button variant="ghost" size="icon-sm" aria-label="Previous capture" title="Previous (Left arrow)" onClick={() => onStep(-1)}>
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Next capture" title="Next (Right arrow)" onClick={() => onStep(1)}>
              <ChevronRight />
            </Button>
            {c && (
              <Button ref={openButton} variant="ghost" size="icon-sm" aria-label={open ? "Back to canvas" : "View full page"} title={open ? "Back to canvas (Esc)" : "View full page (Space)"} onClick={toggle}>
                {open ? <Minimize2 /> : <Maximize2 />}
              </Button>
            )}
            <Button variant="ghost" size="icon-sm" aria-label="Close details" onClick={onClose}>
              <X />
            </Button>
          </span>
        </div>
        {c && !open && (
          <div className="relative shrink-0 border-b">
            <ShotScroller section={c.id === section?.captureId ? section : undefined} item={c} detail={detail} hot={hot} all={false} tabStop onOpen={toggle} className="bg-card" viewportClassName="max-h-[38vh] [&>div]:block!" />
            <OpenHint onOpen={toggle} />
          </div>
        )}
        <ScrollArea className="min-h-0 flex-1">
          {c ? <Essentials sets={sets} item={c} detail={detail} hot={hot} onHot={setHot} onRecapture={again} onSimilar={() => onSimilar(c.id, hostOf(c.url))} capturing={capturing} failed={!!c && failedId === c.id && !detail} onRetryDetail={() => setTries((n) => n + 1)} sitePages={base && onOpenPage && onAddPages ? <SitePages item={base} refreshKey={siteKey} onOpen={onOpenPage} onAdd={onAddPages} wrap={(body) => <Sec title="More pages of this site">{body}</Sec>} /> : null} versions={{ history: mine, onView: (id) => setViewId(id === base?.id ? null : id), onCompare: () => setAsking("compare"), onDelete: () => setAsking("delete") }} /> : <FailureDetail f={item as Failure} onRetry={() => onRetry(item as Failure)} onRemove={() => onRemove(item as Failure)} />}
        </ScrollArea>
      </div>
      {asking === "compare" && mine && c && <CompareDialog history={mine} initial={c.id} onClose={() => setAsking(null)} />}
      {asking === "delete" && c && <DeleteDialog version={c} count={mine?.count ?? base?.versions ?? 1} onCancel={() => setAsking(null)} onConfirm={() => void remove()} />}
    </aside>
  )
}
