// Capture details.
//
// A 520 px panel: the page's picture on top, staying put, with its parts and its recording on it;
// under it what the page is, why it is kept, what to do with it, and three tabs: Design, Pages,
// History. "View full page" (Space, or a click on the picture) lays the whole screenshot over the
// canvas beside the values; Escape gives the canvas back. Gaps in a capture are said under the
// title, because most real captures have at least one. The parts of the panel are in ./panel.
//
// Text here is never the "faint" gray: at 3.7:1 on the background it is too weak for labels
// and numbers that have to be read. Secondary text is the muted gray (7.1:1).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { ChevronLeft, ChevronRight, Copy, Ellipsis, ExternalLink, Files, Images, Maximize2, Minimize2, RotateCw, Trash2, X } from "lucide-react"
import { toast } from "sonner"

import { Changes } from "@/components/panel/Changes"
import { useCopied } from "@/components/panel/copied"
import { Design } from "@/components/panel/Design"
import { Note } from "@/components/panel/Note"
import { Notice } from "@/components/panel/Notice"
import { CaptureDialog, PagesBlock } from "@/components/panel/Pages"
import { Recording } from "@/components/panel/Recording"
import { OnDemand, SectionList } from "@/components/panel/Sections"
import { SetButton, type PanelSetsProps } from "@/components/panel/SetButton"
import { press, ring, scrolls, small } from "@/components/panel/ui"
import { usePart } from "@/components/panel/use-part"
import { VersionDate } from "@/components/panel/VersionDate"
import { SendToAI } from "@/components/SendToAI"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CompareDialog, DeleteDialog } from "@/components/VersionHistory"
import { PAGE_WIDTH, type SectionHit, cachedDetail, fetchDetail, fetchHistory, fetchSitePages, hostOf, panelShotUrl, readyPicture, recapture, removeCapture, screenshotUrl, shotStartUrl, titleOf, type Capture, type CaptureDetail, type Failure, type History, type PaletteColor, type Section, type SitePages } from "@/lib/api"
import { arrive, calm, soften } from "@/lib/open-motion"

const MAX_RATIO = 1.7 // a card shows the top of the page, at most this many times as tall as wide
const fmt = (n: number) => Math.round(n).toLocaleString("en-US")
const px = (n: number) => `${fmt(n)} px` // the number and its unit stay on one line
const fmtDate = (t: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(t)

function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,112px)_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="tabular-nums [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** A gap in the capture, said on the full page. Pattern and words, no hue. */
function Gap({ children }: { children: ReactNode }) {
  return <p className="mt-2.5 border-s border-dashed border-muted-foreground ps-2.5 text-xs text-pretty text-muted-foreground">{children}</p>
}

// ---------- the screenshot ----------

/** Where on the whole page a palette colour sits: the server gives it on the card picture (the top of the page). */
const markAt = (c: { width: number; height: number }, p: PaletteColor) => {
  const top = Math.min(c.height, c.width * MAX_RATIO)
  return { x: p.x, y: (p.y * top) / c.height }
}

/** A picture that is not seen until all of it can be: a large one is otherwise drawn in bands, from the top. */
function Whole({ src, alt }: { src: string; alt: string }) {
  const [ready, setReady] = useState(false)
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    let alive = true
    image.current?.decode().then(
      () => alive && setReady(true),
      () => alive && setReady(true)
    )
    return () => void (alive = false)
  }, [src])
  return <img ref={image} src={src} alt={alt} aria-hidden={!alt || undefined} decoding="async" className="absolute inset-0 size-full" style={{ opacity: ready ? 1 : 0 }} />
}

/** How long the page before stays when the next one's picture is slow to come. */
const HOLD_MS = 500

/** The capture whose picture is shown. It follows the one asked for as soon as that picture is ready, so the change is one frame. */
function useShown<T extends { id: string }>(next: T): T {
  const [shown, setShown] = useState(next)
  useEffect(() => {
    let alive = true
    const show = () => alive && setShown(next)
    const late = window.setTimeout(show, HOLD_MS)
    void readyPicture(shotStartUrl(next.id)).then(show)
    return () => {
      alive = false
      window.clearTimeout(late)
    }
    // the same capture with new facts is not another picture
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next.id])
  return shown.id === next.id ? next : shown
}

/** The whole page, with a labelled sample where a palette colour was found. */
function Shot({ item, detail, marks, sheet, onOpen, section, outline, full }: { /** the original, for a view wide enough to show it */ full: boolean; outline?: Section | undefined; item: Capture; detail: CaptureDetail | null; marks: PaletteColor[]; sheet: RefObject<HTMLDivElement | null>; onOpen?: () => void; section?: SectionHit | undefined }) {
  const shape = detail?.screenshot ?? { width: item.width, height: item.height }
  return (
    <div ref={sheet} onClick={onOpen} className={"relative w-full overflow-hidden bg-card" + (onOpen ? " cursor-zoom-in" : "")} style={{ aspectRatio: `${shape.width} / ${shape.height}` }}>
      {/* the picture the canvas already holds (the browser has it cached) is there from the first frame; the full screenshot replaces it */}
      <img key={"start-" + item.id} aria-hidden src={shotStartUrl(item.id)} alt="" decoding="sync" className="absolute inset-x-0 top-0 block w-full" />
      <Whole key={item.id} src={panelShotUrl(item.id)} alt={`Full-page screenshot of ${hostOf(item.url)}`} />
      {full && <Whole key={"full-" + item.id} src={screenshotUrl(item.id)} alt="" />}
      {/* the part a search found */}
      {[outline ?? section].map((o) => o && <span key={o.top} aria-hidden className="pointer-events-none absolute inset-x-0 border-2 border-ring" style={{ top: `${((o.top * shape.width) / PAGE_WIDTH / shape.height) * 100}%`, height: `${((o.height * shape.width) / PAGE_WIDTH / shape.height) * 100}%` }} />)}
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
function ShotScroller({ item: asked, detail: askedDetail, hot, all, tabStop, full, className, viewportClassName, onOpen, children, section, outline, onPosition }: { full: boolean; outline?: Section | undefined; onPosition?: (top: number, seen: number) => void; section?: SectionHit | undefined; item: Capture; detail: CaptureDetail | null; hot: string | null; all: boolean; tabStop: boolean; className: string; viewportClassName?: string; onOpen?: () => void; children?: (shot: ReactNode) => ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const item = useShown(asked)
  const detail = item.id === asked.id ? askedDetail : null
  const colors = detail?.palette?.colors ?? []
  const shownId = useRef(item.id)
  /** In the page's own 1280 px: how far down the view starts, and how much of it shows. */
  const report = () => {
    const s = scroller.current
    const el = sheet.current
    if (s && el && el.offsetWidth) onPosition?.((s.scrollTop * PAGE_WIDTH) / el.offsetWidth, (s.clientHeight * PAGE_WIDTH) / el.offsetWidth)
  }
  // before it is painted, or the new page is seen for a frame where the last one was scrolled to
  useLayoutEffect(() => {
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
  const shot = <Shot full={full} outline={item.id === asked.id ? outline : undefined} section={item.id === asked.id ? section : undefined} item={item} detail={detail} sheet={sheet} onOpen={onOpen} marks={all ? colors : colors.filter((o) => o.hex === hot)} />
  return (
    // focusable, so the page can be scrolled with the keyboard
    <ScrollArea
      className={className}
      {...scrolls}
      orientation="both"
      viewportRef={scroller}
      viewportProps={{ onScroll: report, tabIndex: tabStop ? 0 : -1, role: "region", "aria-label": `Screenshot of ${hostOf(item.url)}, scrollable`, "data-shot-scroller": true, className: `${viewportClassName ?? ""} ${tabStop ? "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset" : ""}` }}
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

// ---------- the values ----------

/** The server's reason codes, as what they mean for the reader. */
const SAY: Record<string, string> = {
  network_never_idle: "The page was still loading, so parts may be missing.",
  blank_screenshot: "The picture is almost one colour, so the page may not have drawn.",
  bot_challenge: "A bot check appeared instead of the page.",
  no_title: "The page has no title.",
}
const say = (r: { code: string; text: string }) => SAY[r.code] ?? (r.code.startsWith("http_") ? `The server answered ${r.code.slice(5)}.` : r.text + ".")

type Pages = { saved: SitePages | null; onOpen: (id: string) => void; onDialog: () => void }
type Versions = { history: History | null; onView: (id: string) => void; onCompare: () => void }

function Values({ item, detail, onHot, onRecapture, onSimilar, capturing, versions, failed, onRetryDetail, pages, sets }: { item: Capture; detail: CaptureDetail | null; onHot: (hex: string | null) => void; onRecapture: () => void; onSimilar: () => void; capturing: boolean; versions: Versions; failed: boolean; onRetryDetail: () => void; pages: Pages | null; sets?: PanelSetsProps | undefined }) {
  const [tab, setTab] = useState("Design")
  const copier = useCopied()
  const [copied] = copier
  const { history } = versions
  const many = history && history.count > 1 ? history : null
  const status = detail?.status ?? item.status
  // a missing heading is said where the fonts are, not here
  const gaps = detail?.reasons.filter((r) => r.code !== "no_h1") ?? []
  const again = capturing ? undefined : "Capture again"
  const tabs = ["Design", ...(pages ? ["Pages"] : []), ...(many ? ["History"] : [])]
  const shown = tabs.includes(tab) ? tab : "Design"
  return (
    <div className="flex flex-col gap-5 p-4 pb-20">
      {/* what it is, why it is kept, anything wrong with it, then what to do with it */}
      <div className="flex flex-col gap-3">
        <header>
          {/* focus comes here when another page of the site is opened from this panel */}
          <h2 data-panel-title tabIndex={-1} className={`-mx-1 line-clamp-2 rounded-sm px-1 text-[17px] leading-6 font-semibold tracking-tight text-balance [overflow-wrap:anywhere] ${ring}`}>
            {titleOf(item)}
          </h2>
          <p className={small + " mt-1 flex min-w-0 items-center gap-2"}>
            <a href={item.url} target="_blank" rel="noreferrer" title="Open the site" className={`flex min-w-0 items-center gap-1 rounded hover:text-foreground ${ring}`}>
              <span className="truncate">{item.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</span>
              <ExternalLink aria-hidden className="size-3 shrink-0" />
            </a>
            <span aria-hidden>·</span>
            <VersionDate history={history} viewing={item.id} date={item.capturedAt} onView={versions.onView} onCompare={versions.onCompare} />
          </p>
        </header>
        {detail && <Note key={detail.id} detail={detail} />}
        {capturing && <Notice>Capturing it again. It is kept only if the page changed.</Notice>}
        {status === "blocked" ? (
          <Notice action={again} onAction={onRecapture}>
            The site blocked this capture. You are looking at its block page.
          </Notice>
        ) : (
          gaps.length > 0 && (
            <Notice action={again} onAction={onRecapture}>
              {gaps.map((r) => (r.code === "screenshot_truncated" ? `A very long page. The picture stops at ${px(detail!.screenshot.height)}.` : say(r))).join(" ")}
            </Notice>
          )
        )}
        {!detail && !failed && <p className={small}>Reading the capture…</p>}
        {!detail && failed && (
          <Notice action="Try again" onAction={onRetryDetail}>
            The capture could not be read. Check that the server is running.
          </Notice>
        )}
        <div className="flex gap-2">
          {detail && (
            <span className="contents [&>button]:h-9 [&>button]:flex-1 [&>button]:rounded-[10px] [&>button]:!bg-primary [&>button]:!text-primary-foreground [&>button]:transition-transform [&>button]:active:scale-[0.96]">
              <SendToAI c={detail} />
            </span>
          )}
          <Button variant="secondary" size="sm" className={`h-9 flex-1 gap-2 rounded-[10px] ${press}`} onClick={onSimilar}>
            <Images /> Find similar
          </Button>
          {sets && <SetButton {...sets} />}
        </div>
        {copied === item.url && <p className={small}>Address copied</p>}
      </div>

      <Tabs value={shown} onValueChange={setTab} className="gap-4">
        <div className="sticky top-0 z-10 -mx-4 border-b bg-background px-4 pb-1">
          <TabsList variant="line" className="gap-4 p-0">
            {tabs.map((name) => (
              <TabsTrigger key={name} value={name} className="flex-none px-0 text-[13px]">
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value={shown}>
          {shown === "Design" &&
            (status === "blocked" ? (
              // a block page's colours and fonts are not the site's
              <p className={small}>Nothing to read from a block page.</p>
            ) : (
              detail && (
                <Design key={detail.id} id={detail.id} look={detail.look} facts={{ colors: detail.palette?.colors ?? [], signals: detail.signals }} copier={copier} onHot={onHot} tags={detail.tags}>
                  {detail.signals && detail.signals.bodySize === undefined && (
                    <Notice action={again} onAction={onRecapture}>
                      These fonts come from an old reading and are often wrong.
                    </Notice>
                  )}
                </Design>
              )
            ))}
          {shown === "Pages" && pages && <PagesBlock pages={pages.saved} onOpenPage={pages.onOpen} onDialog={pages.onDialog} />}
          {shown === "History" && many && <Changes history={many} viewing={item.id} onView={versions.onView} onCompare={versions.onCompare} />}
        </TabsContent>
      </Tabs>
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
        <section className="mt-6">
          <h3 className="mb-2 text-[13px] font-medium">What happened</h3>
          <Rows rows={[["Attempted", fmtDate(f.attemptedAt)], ["Error", f.errorType]]} />
        </section>
      </div>
    </>
  )
}

// ---------- the page, opened up over the canvas ----------

function Reader({ item, detail, hot, onClose, section }: { item: Capture; detail: CaptureDetail | null; hot: string | null; onClose: () => void; section?: SectionHit | undefined }) {
  const [actual, setActual] = useState(false)
  const [all, setAll] = useState(false)
  const toggle = "text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground"
  const shape = detail?.screenshot ?? { width: item.width, height: item.height }
  const sections = partsOf(detail)
  const [top, setTop] = useState(0)
  const body = useRef<HTMLDivElement>(null)
  const part = usePart(sections, top)
  const goTo = (i: number) => (part.choose(i), scrollToPart(body.current?.querySelector<HTMLElement>("[data-shot-scroller]"), body.current?.querySelector<HTMLElement>("[data-grow]"), sections[i]!))
  return (
    // beside the values on a wide window; over everything on a narrow one, where there is no room for both
    <div data-reader className="absolute inset-y-0 right-(--values-w) z-20 flex w-[calc(100vw-var(--values-w))] flex-col bg-background max-lg:fixed max-lg:inset-0 max-lg:z-30 max-lg:w-auto">
      {/* a click here leaves the keys with the page, so it still scrolls with Page Down */}
      <div className="@container shrink-0 border-b" onMouseDown={(e) => e.preventDefault()}>
        <div className="flex min-h-11 flex-wrap items-center gap-x-1 px-2 py-1.5">
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onClose}>
          <ChevronLeft /> Back to canvas <Kbd className="ml-0.5">Esc</Kbd>
        </Button>
        <span className="ml-auto px-2 text-xs text-muted-foreground tabular-nums @max-[820px]:hidden">
          {fmt(shape.width)} × {px(shape.height)}
        </span>
        <Button variant="ghost" size="sm" aria-pressed={all} className={toggle + " @max-[820px]:ml-auto"} onClick={() => setAll((a) => !a)}>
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
          <a href={screenshotUrl(item.id)} target="_blank" rel="noreferrer" title="Open screenshot file">
            <ExternalLink aria-hidden className="@min-[640px]:hidden" />
            <span className="@max-[640px]:sr-only">Open screenshot file</span>
          </a>
        </Button>
        </div>
      </div>
      <div ref={body} className="flex min-h-0 flex-1">
      {sections.length > 0 && <SectionList id={item.id} sections={sections} current={part.current} onGo={goTo} className="shrink-0 border-r" />}
      <div {...part.release} className="flex min-h-0 min-w-0 flex-1">
      <ShotScroller full outline={part.chosen} section={section} onPosition={(at, seen) => setTop(at + seen / 3)} item={item} detail={detail} hot={hot} all={all} tabStop={false} className="relative min-h-0 min-w-0 flex-1" viewportClassName={actual ? "" : "[&>div]:block!"}>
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
      </div>
    </div>
  )
}

const PANEL_W = 520

/** Only where there is something to move between: a few parts, on a page longer than a screen and a half. */
const partsOf = (d: CaptureDetail | null) => (d && d.sections.length >= 3 && (d.screenshot.height * PAGE_WIDTH) / d.screenshot.width >= 1620 ? d.sections : [])
function scrollToPart(scroller: HTMLElement | null | undefined, sheet: HTMLElement | null | undefined, s: Section) {
  if (!scroller || !sheet) return
  const top = sheet.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop + (s.top * sheet.offsetWidth) / PAGE_WIDTH
  scroller.scrollTo({ top: Math.max(0, top - 12), behavior: calm() ? "auto" : "smooth" })
}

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

export type PanelProps = {
  item: Capture | Failure
  /** The sets this capture is in, and the ways to change them. */
  sets?: PanelSetsProps | undefined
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
  const [asking, setAsking] = useState<"compare" | "delete" | "pages" | null>(null)
  const [menu, setMenu] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [seen, setSeen] = useState(0)
  const [copied, copy] = useCopied()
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

  // ---------- the other pages of this site ----------
  // the last answer stays until this capture's comes, so the tab does not jump
  const [pages, setPages] = useState<SitePages | null>(null)
  const openedPage = useRef(false)
  const hasPages = !!(base && onOpenPage && onAddPages)
  useEffect(() => {
    if (!base || !hasPages) return
    let alive = true
    fetchSitePages(base.id).then((p) => alive && setPages(p), () => alive && setPages(null))
    return () => {
      alive = false
    }
  }, [base?.id, siteKey, hasPages]) // eslint-disable-line react-hooks/exhaustive-deps
  // opening another page took its button away: the focus goes to the new title
  useEffect(() => {
    if (!openedPage.current) return
    openedPage.current = false
    aside.current?.querySelector<HTMLElement>("[data-panel-title]")?.focus()
  }, [item.id])
  const openPage = (id: string) => {
    openedPage.current = true
    onOpenPage?.(id)
  }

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
  const parts = partsOf(detail)
  const part = usePart(parts, seen)
  useEffect(() => {
    setHot(null)
    setPlaying(false)
    setSeen(0)
    part.choose(null)
  }, [item.id, viewId]) // eslint-disable-line react-hooks/exhaustive-deps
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

  const found = c && c.id === section?.captureId ? section : undefined
  const picture = () => aside.current?.querySelector<HTMLElement>("[data-values] [data-shot-scroller]")
  const items = c
    ? [
        { icon: Copy, label: "Copy address", hint: "", run: () => copy(c.url) },
        ...(hasPages ? [{ icon: Files, label: "Capture more pages…", hint: pages ? (pages.links === "unread" ? "Menu not read yet" : `${pages.saved.length} saved, ${pages.candidates.length} more on its menu`) : "", run: () => setAsking("pages") }] : []),
        { icon: RotateCw, label: "Capture again", hint: "Adds a version if the page changed", run: again },
        { icon: Trash2, label: mine && mine.count > 1 ? "Delete this version…" : "Delete capture…", hint: "Cannot be undone", run: () => setAsking("delete") },
      ]
    : []

  return (
    // the panel keeps its width when the page opens up, so the canvas underneath is not resized
    <aside ref={aside} aria-label="Capture details" data-open={open} style={{ width: wide ? panelW : undefined, "--values-w": `${panelW}px` } as React.CSSProperties} className="relative flex shrink-0 border-l bg-background max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-20 max-lg:w-full max-lg:max-w-[420px]">
      {open && c && <Reader item={c} detail={detail} hot={hot} section={found} onClose={() => setOpen(false)} />}
      <div data-values className="ml-auto flex min-h-0 w-(--values-w) max-w-full flex-col max-lg:w-full">
        <div className="flex min-h-11 shrink-0 items-center gap-0.5 border-b pr-2 pl-4">
          <span className={small + " mr-auto tabular-nums"}>{position}</span>
          <Button variant="ghost" size="icon-sm" className={press} aria-label="Previous capture" title="Previous (Left arrow)" onClick={() => onStep(-1)}>
            <ChevronLeft />
          </Button>
          <Button variant="ghost" size="icon-sm" className={press} aria-label="Next capture" title="Next (Right arrow)" onClick={() => onStep(1)}>
            <ChevronRight />
          </Button>
          {c && (
            <>
              <Button ref={openButton} variant="ghost" size="icon-sm" className={press} aria-label={open ? "Back to canvas" : "View full page"} title={open ? "Back to canvas (Esc)" : "View full page (Space)"} onClick={toggle}>
                {open ? <Minimize2 /> : <Maximize2 />}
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
            </>
          )}
          <Button variant="ghost" size="icon-sm" className={press} aria-label="Close details" onClick={onClose}>
            <X />
          </Button>
        </div>
        {c && !open && (
          // the recording's own shape, so playing it moves nothing; a short window crops both alike
          <div className="relative aspect-[640/540] max-h-[46vh] w-full shrink-0 overflow-hidden border-b bg-card">
            <div {...part.release} className="absolute inset-0">
            <ShotScroller full={false} outline={part.chosen} section={found} onPosition={(at, h) => setSeen(at + h / 3)} item={c} detail={detail} hot={hot} all={false} tabStop onOpen={toggle} className="!absolute inset-0" viewportClassName="[&>div]:block!" />
            </div>
            {parts.length > 0 && !playing && <OnDemand key={"parts-" + c.id} id={c.id} sections={parts} current={part.current} onGo={(i) => (part.choose(i), scrollToPart(picture(), picture()?.querySelector("img")?.parentElement, parts[i]!))} startOpen={!!found} />}
            {detail?.hasVideo && c.status !== "blocked" && <Recording key={"recording-" + c.id} id={c.id} onPlaying={(on) => (on && picture()?.scrollTo({ top: 0 }), setPlaying(on))} />}
          </div>
        )}
        <ScrollArea {...scrolls} className="min-h-0 flex-1" viewportProps={{ className: "overscroll-contain [&>div]:block!" }}>
          {c ? (
            <Values
              key={base!.id}
              item={c}
              detail={detail}
              sets={sets}
              onHot={setHot}
              onRecapture={again}
              onSimilar={() => onSimilar(c.id, hostOf(c.url))}
              capturing={capturing}
              failed={failedId === c.id && !detail}
              onRetryDetail={() => setTries((n) => n + 1)}
              pages={hasPages ? { saved: pages, onOpen: openPage, onDialog: () => setAsking("pages") } : null}
              versions={{ history: mine, onView: (id) => setViewId(id === base?.id ? null : id), onCompare: () => setAsking("compare") }}
            />
          ) : (
            <FailureDetail f={item as Failure} onRetry={() => onRetry(item as Failure)} onRemove={() => onRemove(item as Failure)} />
          )}
        </ScrollArea>
        <span role="status" className="sr-only">{copied ? "Copied" : ""}</span>
      </div>
      {asking === "compare" && mine && c && <CompareDialog history={mine} initial={c.id} onClose={() => setAsking(null)} />}
      {asking === "delete" && c && <DeleteDialog version={c} count={mine?.count ?? base?.versions ?? 1} onCancel={() => setAsking(null)} onConfirm={() => void remove()} />}
      {asking === "pages" && c && onAddPages && <CaptureDialog pages={pages} id={c.id} host={hostOf(c.url)} onAdd={onAddPages} onClose={() => setAsking(null)} />}
    </aside>
  )
}
