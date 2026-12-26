// The server's /api and /ws, as the canvas uses them. Shapes mirror
// src/infra/sqlite/library-queries.ts and src/core/domain/progress.ts; keep them in step.
import { useCallback, useEffect, useReducer, useRef, useState } from "react"
import { libraryReducer, loading, retryIn, view, type LibraryEvent, type LibraryState } from "./library-machine"
import { inBatches, type CaptureAnswer } from "./links"

export type CaptureStatus = "complete" | "partial" | "blocked"
export type PageType = "saas" | "brand" | "ecommerce" | "editorial" | "docs" | "portfolio" | "apps" | "other"

export type Capture = {
  kind: "capture"
  id: string
  url: string
  title: string
  capturedAt: number
  status: CaptureStatus
  pageType: PageType | null
  /** pixel size of the stored screenshot and its device scale */
  width: number
  height: number
  scale: number
  /** how many captures this address has; the card shows the newest */
  versions: number
  /** what the pages of one site are grouped by */
  site: string
  /** how many addresses of the site are stored, this one included */
  pages: number
  /** when this address was captured for the first time */
  firstCapturedAt: number
  /** not the newest of its address: only a search brings these to the canvas */
  older?: true
}

export type Failure = {
  kind: "failure"
  id: string
  url: string
  site: string
  attemptedAt: number
  errorType: string
  reason: string
}

export type Item = Capture | Failure

export type PaletteColor = { hex: string; share: number; x: number; y: number }
type Font = { family: string | null; weight: number | null }

/** One capture in full: what the details panel shows and the read pass plays over. */
export type CaptureDetail = {
  id: string
  url: string
  urlRaw: string
  title: string
  note: string
  capturedAt: number
  durationMs: number | null
  httpStatus: number | null
  status: CaptureStatus
  reasons: { code: string; text: string }[]
  screenshot: { width: number; height: number; scale: number }
  signals: {
    pageHeight: number
    mainContentWidth: number | null
    headingFont: Font
    bodyFont: Font
    typographyRatio: number
    dominantColors: string[]
    /** Missing on captures whose fonts were read the old, less exact way. */
    bodySize?: number
    headingSize?: number | null
  } | null
  palette: { colors: PaletteColor[] } | null
  tags: string[]
  /** How the page is shaped; null on captures made before it was measured. */
  look: Look | null
  hasVideo: boolean
  sections: Section[]
}

export type Section = { top: number; height: number; kind: string | null; text: string }
type Box = { top: number; left: number; width: number; height: number }
export type TextStyle = { font: string; size: number; weight: string; lineHeight: string; spacing: string; transform: string; color: string }
export type PageButton = { box: Box; radius: number; background: string | null; color: string; border: string | null; label?: string; style?: TextStyle; shadow?: string | null; image?: string | null; backdrop?: string }
export type TextSample = Box & { text?: string; style?: TextStyle; backdrop?: string }
export type KeptFont = { family: string; weight: string; style: string; range?: string; asset?: string }
export type Look = { fonts?: KeptFont[]; radius: { value: number }[]; buttons: PageButton[]; samples: { heading: TextSample | null; body: TextSample | null } }

const detailCache = new Map<string, CaptureDetail>()
/** A detail already fetched, so stepping back to a capture opens it with its values at once. */
export const cachedDetail = (id: string) => detailCache.get(id)

export const screenshotUrl = (id: string) => `/api/captures/${id}/screenshot`
/** The whole page at the width the details panel shows it. */
export const panelShotUrl = (id: string) => `/api/captures/${id}/screenshot?size=panel`
/** What the panel shows first: the picture of the card, which is the top of the page. */
export const shotStartUrl = (id: string) => `${imageBase(id)}?w=480`

// Decoded pictures are held here for as long as they may be shown next: one that is asked for only
// when it is needed leaves the panel with nothing, or with half of it, for a few frames.
const held = new Map<string, { image: HTMLImageElement; ready: Promise<unknown> }>()
const HELD = 12

/** Gets a picture ready to be shown whole. Resolves when it is, or cannot be. */
export function readyPicture(url: string): Promise<unknown> {
  const has = held.get(url)
  if (has) {
    held.delete(url)
    held.set(url, has)
    return has.ready
  }
  const image = new Image()
  image.src = url
  const ready = image.decode().catch(() => held.delete(url))
  held.set(url, { image, ready })
  while (held.size > HELD) held.delete(held.keys().next().value!)
  return ready
}

export type BriefFormat = "prompt-build" | "prompt-discuss" | "design" | "tokens" | "record"
export const fetchBrief = async (id: string, format: BriefFormat, tokens: "css" | "tailwind" | "none" = "css"): Promise<string> => {
  const res = await fetch(`/api/captures/${id}/brief?format=${format}&tokens=${tokens}`)
  if (!res.ok) throw new Error(`The library answered ${res.status}`)
  return res.text()
}
const post = async (url: string) => {
  const res = await fetch(url, { method: "POST" })
  if (!res.ok) throw new Error(`The library answered ${res.status}`)
}
export type Hit = { id: string; score: number | null }
/** Words and filters, answered by the server. A filter on its own needs no language model. */
export const searchLibrary = async (q: string, filter: { type?: string | undefined; status?: string | undefined }): Promise<Hit[]> => {
  const params = new URLSearchParams({ q, limit: "500" })
  if (filter.type) params.set("type", filter.type)
  if (filter.status) params.set("status", filter.status)
  const res = await fetch(`/api/search?${params}`)
  if (!res.ok) throw new Error(`The library answered ${res.status}`)
  return ((await res.json()) as { data: Hit[] }).data
}

export type Facets = { fonts: { name: string; count: number }[]; colors: string[] }
export const fetchFacets = async (): Promise<Facets> => {
  const res = await fetch("/api/facets")
  if (!res.ok) throw new Error(await failText(res))
  return (await res.json()) as Facets
}

/** The sites whose screenshot looks closest to this capture's, best first. */
export const fetchSimilar = async (id: string): Promise<Hit[]> => {
  const res = await fetch(`/api/captures/${id}/similar`)
  if (!res.ok) throw new Error(await failText(res))
  return ((await res.json()) as { data: Hit[] }).data
}

/** Links to capture: one job each, however many there are. The server says which links it would not take. With `set`, each saved page joins it. */
export const startCaptures = (urls: string[], set?: string) =>
  inBatches(urls, async (batch) => {
    const res = await fetch("/api/captures", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls: batch, ...(set ? { set } : {}) }) })
    const body = (await res.json().catch(() => ({}))) as Partial<CaptureAnswer>
    return { ok: res.ok, jobs: body.jobs ?? [], rejected: body.rejected ?? [], capped: body.capped ?? [], error: body.error ?? `The library answered ${res.status}` }
  })

const failText = async (res: Response) => ((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The library answered ${res.status}`

export const recapture = async (id: string) => {
  const res = await fetch(`/api/captures/${id}/recapture`, { method: "POST" })
  if (!res.ok) throw new Error(await failText(res))
}

// ---------- the other pages of a site ----------

/** A site's saved pages (this one left out) and the pages its menu links to that could be captured. `"unread"`: its menu was never read. */
export type SitePages = { links: "read" | "unread"; saved: { id: string; url: string; title: string }[]; candidates: { url: string; label: string }[] }

export const fetchSitePages = async (id: string): Promise<SitePages> => {
  const res = await fetch(`/api/captures/${id}/pages`)
  if (!res.ok) throw new Error(await failText(res))
  return (await res.json()) as SitePages
}
/** Visits the page once to read its menu ("Find pages"); saves no capture. */
export const findSitePages = async (id: string): Promise<SitePages> => {
  const failed = "Could not read the site's menu"
  // the visit can be long; a dropped connection says no more than the library's own refusal would
  const res = await fetch(`/api/captures/${id}/pages`, { method: "POST" }).catch(() => {
    throw new Error(failed)
  })
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || failed)
  return (await res.json()) as SitePages
}

// ---------- history of an address ----------

export type VersionChanges = {
  same: boolean
  palette: { added: string[]; removed: string[] }
  fonts: { role: "Headings" | "Body"; from: string | null; to: string | null }[]
  pageHeight: { from: number; to: number } | null
  contentWidth: { from: number | null; to: number | null } | null
}
export type HistoryVersion = {
  id: string
  capturedAt: number
  status: CaptureStatus
  title: string
  width: number
  height: number
  scale: number
  palette: string[]
  headingFont: string | null
  bodyFont: string | null
  pageHeight: number | null
  contentWidth: number | null
  changes: VersionChanges | null
}
export type History = { url: string; count: number; limit: number; versions: HistoryVersion[] }

export const fetchHistory = async (id: string): Promise<History> => {
  const res = await fetch(`/api/captures/${id}/history`)
  if (!res.ok) throw new Error(await failText(res))
  return (await res.json()) as History
}
/** Removes one capture. The library answers 404 for one already gone, which is the same outcome. */
export const removeCapture = async (id: string) => {
  const res = await fetch(`/api/captures/${id}`, { method: "DELETE" })
  if (!res.ok && res.status !== 404) throw new Error(await failText(res))
}
/** A part of a page that a search found. Top and height are in CSS pixels of the 1,280 wide page. */
export type SectionHit = { captureId: string; index: number; top: number; height: number; image: string; answers: boolean }
export const PAGE_WIDTH = 1280
/** For each capture with a part that answers the search, its best such part; best capture first. */
export const searchSections = async (q: string): Promise<Map<string, SectionHit>> => {
  const res = await fetch(`/api/sections?${new URLSearchParams({ q, limit: "200" })}`)
  if (!res.ok) throw new Error(`The library answered ${res.status}`)
  const best = new Map<string, SectionHit>()
  for (const hit of ((await res.json()) as { data: SectionHit[] }).data) if (hit.answers && !best.has(hit.captureId)) best.set(hit.captureId, hit)
  return best
}

/** The captures with these ids, whichever version they are: the older versions a search found. */
export const fetchCapturesById = async (ids: string[]): Promise<Capture[]> => {
  if (!ids.length) return []
  const res = await fetch(`/api/captures?ids=${ids.join(",")}`)
  if (!res.ok) throw new Error(await failText(res))
  return ((await res.json()) as { data: Item[] }).data.filter((it): it is Capture => it.kind === "capture")
}
export const retryFailure = (id: string) => post(`/api/failures/${id}/retry`)
export const removeFailure = async (id: string) => {
  const res = await fetch(`/api/failures/${id}`, { method: "DELETE" })
  if (!res.ok && res.status !== 404) throw new Error(`The library answered ${res.status}`)
}

export type JobState = "queued" | "running" | "done" | "failed" | "unchanged" | "cancelled"
/** A capture being made. `done` and `failed` stay until the card has played its last moment. */
export type Job = { id: string; url: string; site: string; state: JobState; captureId?: string; failureId?: string; capturedAt?: number }

export type ProgressMsg =
  | { type: "progress"; jobId: string; stage: "loading" | "extracting" | "screenshot" | "saving" | "reading" }
  | { type: "progress"; jobId: string; stage: "loaded"; httpStatus: number | null }
  | { type: "progress"; jobId: string; stage: "scrolling"; y: number; pageHeight: number }
  | { type: "frame"; jobId: string; stage: "frame"; data: string }

type JobMsg = { type: "job"; jobId: string; url: string; site: string; state: JobState; captureId?: string; failureId?: string; capturedAt?: number }

/** Widths the server makes card pictures at. Keep in step with CARD_WIDTHS in src/infra/image/screenshot.ts. */
export const CARD_SIZES = [120, 240, 480, 960, 1280]
export const imageBase = (id: string) => `/api/captures/${id}/image`

export const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "")
  } catch {
    return u
  }
}
export const titleOf = (c: Capture) => c.title || hostOf(c.url)

const loadList = async (): Promise<Item[]> => {
  const res = await fetch("/api/captures")
  if (!res.ok) throw new Error(`The library answered ${res.status}`)
  return ((await res.json()) as { data: Item[] }).data
}

export const fetchDetail = async (id: string): Promise<CaptureDetail> => {
  const res = await fetch(`/api/captures/${id}`)
  if (!res.ok) throw new Error(`The library answered ${res.status}`)
  const detail = (await res.json()) as CaptureDetail
  detailCache.set(id, detail)
  return detail
}

/** Saves why a site is kept. Every version of the address shares it, so cached details are brought up to date. */
export const saveNote = async (id: string, url: string, note: string): Promise<void> => {
  const res = await fetch(`/api/captures/${id}/note`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note }), keepalive: true })
  if (!res.ok) throw new Error(`The library answered ${res.status}`)
  for (const d of detailCache.values()) if (d.url === url) d.note = note
}

// ---------- live progress ----------
// Frames arrive several times a second. They go straight to the card that shows them and
// never through React state, which would re-render the canvas for each one.

const sinks = new Map<string, (msg: ProgressMsg) => void>()
const latest = new Map<string, { step?: ProgressMsg; frame?: ProgressMsg }>()

/** Hears a job's progress. What came before the card existed is replayed, newest step and frame only. */
export function watchJob(jobId: string, sink: (msg: ProgressMsg) => void): () => void {
  sinks.set(jobId, sink)
  const seen = latest.get(jobId)
  if (seen?.step) sink(seen.step)
  if (seen?.frame) sink(seen.frame)
  return () => void (sinks.get(jobId) === sink && sinks.delete(jobId))
}

const remember = (msg: ProgressMsg) => {
  const seen = latest.get(msg.jobId) ?? {}
  if (msg.type === "frame") seen.frame = msg
  else seen.step = msg
  latest.set(msg.jobId, seen)
  sinks.get(msg.jobId)?.(msg)
}

// ---------- the search models ----------

/** Where they are. Keep in step with ModelsStatus in src/core/domain/models-status.ts. Downloads are in bytes. */
export type ModelsStatus = { at: "getting" | "stopped" | "reading"; done: number; total: number } | { at: "ready" }

/** In the desktop window, on a first start: what the server runs on is being fetched. In bytes. */
export type SetupStatus = { at: "setup"; done: number; total: number } | { at: "setup-stopped" }
type Desktop = { up: Promise<void>; setup: SetupStatus | null; again: () => void }
/** The window the app runs in, when that is not a browser (desktop/window.js). */
export const desktop = (globalThis as { __desktop?: Desktop }).__desktop

type Status = ModelsStatus | SetupStatus
let models: Status | null = desktop?.setup ?? null
const modelSinks = new Set<(m: Status) => void>()
const tellModels = (m: Status) => {
  models = m
  modelSinks.forEach((sink) => sink(m))
}
if (desktop)
  window.addEventListener("desktop:setup", (e) => {
  const m = (e as CustomEvent<SetupStatus | null>).detail
  if (m) tellModels(m)
})

/** Hears where the search models are: what is known now, then every change. */
export function watchModels(sink: (m: Status) => void): () => void {
  modelSinks.add(sink)
  if (models) sink(models)
  return () => void modelSinks.delete(sink)
}

const askModels = (method: "GET" | "POST") =>
  fetch("/api/models", { method })
    .then((r) => (r.ok ? (r.json() as Promise<ModelsStatus>) : null))
    .then((m) => m && tellModels(m))
    // the socket reconnects by itself and asks again
    .catch(() => {})

/** Asks for a download that stopped to carry on. */
export const retryModels = () => (desktop?.setup ? desktop.again() : void askModels("POST"))

/**
 * Everything on the canvas, newest first, and the captures still being made. The list is
 * refetched when a job finishes: it is small (no pixels), and the server is the one truth.
 */
export function useLibrary() {
  const [state, send] = useReducer<LibraryState<Item>, [LibraryEvent<Item>]>(libraryReducer, loading)
  const asked = useRef(0)
  const [jobs, setJobs] = useState<Job[]>([])
  const [connected, setConnected] = useState(true)
  const timer = useRef(0)
  const refreshRef = useRef<() => void>(() => {})

  useEffect(() => {
    let alive = true
    let socket: WebSocket | null = null
    let retry = 0

    const refresh = () => {
      const seq = ++asked.current
      return loadList().then(
        (items) => alive && send({ type: "loaded", seq, items }),
        (e: Error) => alive && send({ type: "failed", seq, error: e.message })
      )
    }
    refreshRef.current = refresh
    const soon = (ms = 150) => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(refresh, ms)
    }
    const upsert = (job: Job) =>
      setJobs((all) => {
        const at = all.findIndex((j) => j.id === job.id)
        if (at < 0) return [job, ...all]
        const next = all.slice()
        next[at] = { ...next[at], ...job }
        return next
      })
    // Which captures are really running. Whenever the page (re)connects it asks, because a
    // server that restarted forgets its jobs: a card that never finished would wait for ever.
    // What it was doing is in the list, as a capture or as an "interrupted" failure.
    const syncJobs = () =>
      fetch("/api/jobs")
        .then((r) => r.json() as Promise<{ data: { jobId: string; url: string; site: string; state: JobState }[] }>)
        .then(({ data }) => {
          if (!alive) return
          const known = new Set(data.map((j) => j.jobId))
          setJobs((all) => all.filter((j) => j.state === "done" || j.state === "failed" || known.has(j.id)))
          data.forEach((j) => upsert({ id: j.jobId, url: j.url, site: j.site, state: j.state }))
          void refresh()
        })
        .catch(() => {})
    const connect = () => {
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`)
      socket.onmessage = (m) => {
        const msg = JSON.parse(m.data as string) as JobMsg | ProgressMsg | ({ type: "models" } & ModelsStatus)
        if (msg.type === "models") return tellModels(msg)
        if (msg.type === "frame" || msg.type === "progress") return remember(msg)
        if (msg.type !== "job") return
        // a cancelled job leaves nothing: its card goes at once
        if (msg.state === "cancelled") {
          latest.delete(msg.jobId)
          setJobs((all) => all.filter((j) => j.id !== msg.jobId))
          return soon()
        }
        upsert({ id: msg.jobId, url: msg.url, site: msg.site, state: msg.state, ...(msg.captureId ? { captureId: msg.captureId } : {}), ...(msg.failureId ? { failureId: msg.failureId } : {}), ...(msg.capturedAt ? { capturedAt: msg.capturedAt } : {}) })
        if (msg.state === "done" || msg.state === "failed") soon()
      }
      socket.onopen = () => {
        setConnected(true)
        void syncJobs()
        void askModels("GET")
      }
      socket.onclose = () => {
        if (alive) setConnected(false)
        if (alive) retry = window.setTimeout(connect, 2000)
      }
    }
    void refresh()
    // a page opened while captures run still shows them
    void syncJobs()
    void Promise.resolve(desktop?.up).then(() => alive && connect())
    return () => {
      alive = false
      window.clearTimeout(timer.current)
      window.clearTimeout(retry)
      socket?.close()
    }
  }, [])

  // a load that failed is tried again by itself: with the socket up, nothing else would ask
  useEffect(() => {
    const wait = retryIn(state)
    if (wait === null) return
    const t = window.setTimeout(() => refreshRef.current(), wait)
    return () => window.clearTimeout(t)
  }, [state])

  /** The card has played its last moment: the real capture or failure takes its place. */
  const finishJob = useCallback((jobId: string) => {
    latest.delete(jobId)
    setJobs((all) => all.filter((j) => j.id !== jobId))
  }, [])

  return { ...view(state), jobs, connected, finishJob, refresh: () => refreshRef.current() }
}
