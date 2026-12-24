// The infinite canvas: captures in one ungrouped field, an open set or search above it, no
// dragging, nothing overlaps. React decides WHAT is on the canvas; the Surface decides how
// it moves and draws.
import { useLayoutEffect, useEffect, useReducer, useRef, useState } from "react"
import { Layers, Minus, Plus } from "lucide-react"
import { toast } from "sonner"

import { STEP_RATE, Surface } from "./engine"
import { CARD_W, META_H, computeLayout, nearestSlot, type GroupInput, type Layout, type Sticky } from "./layout"
import { OmniBar, type JumpItem } from "./OmniBar"
import { freshIds, gatherSites, noteJobs, pendingRank } from "./sites"
import { useSetsView } from "./use-sets-view"
import { CardMarks, Lasso, SelectionBar, type Box, type Mark } from "@/components/sets/SetOverlay"
import { CardBar, type BarState } from "@/components/sets/CardBar"
import { SetPicker, type At } from "@/components/sets/SetPicker"
import { SetsMenu } from "@/components/sets/SetsMenu"
import { TitleActions } from "@/components/sets/TitleActions"
import "@/components/sets/sets.css"
import { CaptureCard, FailedCard, GeneratingCard, captureRatio, sectionRatio } from "@/components/cards"
import { CapturePanel } from "@/components/CapturePanel"
import { ImportStatus } from "@/components/ImportStatus"
import { versionDate } from "@/components/VersionHistory"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { fetchCapturesById, fetchFacets, fetchSimilar, hostOf, imageBase, removeFailure, retryFailure, searchLibrary, searchSections, startCaptures, titleOf, type Capture, type Facets, type Failure, type Item, type Job, type SectionHit } from "@/lib/api"
import { fileRefusal, readableHost } from "@/lib/links"
import { savedOnly, suggestPages } from "@/lib/set-ideas"
import { useSets } from "@/lib/sets"
import type { BarSets } from "@/components/sets/bar-rows"
import { CARDS_UP_TO, useImport } from "@/lib/use-import"
import { filterOptions, hasFilter, looksLikeUrl, parseLinks, queryLabel, samePage, type Filter } from "@/lib/omni"
import { showTip } from "@/lib/tips"
import { idle, isActive, isSearching, isSlow, searchReducer, shown, type SearchEvent, type SearchState } from "@/lib/search-machine"

/** A capture being made, as a node on the canvas. Its id is `job:` + the job's. */
type JobNode = { kind: "job"; id: string; job: Job }
type Node = Item | JobNode
type Results = { q: string; hits: { id: string; score: number | null }[]; filter: Filter; /** by capture id: the part its card shows */ sections?: Map<string, SectionHit>; /** set when the group is "more like" a capture, not a search */ label?: string }
/** Where a link the person added should land: before this card, in this column. */
type Slot = { before: string | null; col?: number | undefined }

/** What listeners set up once call: the latest version of each. */
type Live = {
  select: (id: string | null) => void
  step: (dir: 1 | -1) => void
  clearSearch: () => void
  addLinks: (links: string[], at?: { x: number; y: number }) => Promise<boolean>
  selected: string | null
  searchActive: boolean
}

const jobNodeId = (jobId: string) => `job:${jobId}`
/** An open set with no card yet still has a place on the canvas. */
const isEmptySet = (id: string) => id.startsWith("empty:")

const SHORTCUTS: [string[], string][] = [
  [["Ctrl", "V"], "Add a link where the pointer is"],
  [["Drop"], "Add links by dropping them"],
  [["/"], "Search or add (also Ctrl K)"],
  [["Ctrl", "scroll"], "Zoom"],
  [["+", "-"], "Zoom in and out"],
  [["F"], "Fit everything"],
  [["Click"], "Open a capture's details"],
  [["Double-click"], "Fly to a capture"],
  [["Space"], "Full page, in the details"],
  [["←", "→"], "Step through captures"],
  [["S"], "Add to a set"],
  [["Shift", "click"], "Select several (or drag a rectangle)"],
  [["Esc"], "Go back one level, or clear the search"],
]

const NO_JOBS: Job[] = []

export function CanvasView({ items, jobs: allJobs, connected, loaded, error, onJobDone, onChanged }: { items: Item[]; jobs: Job[]; connected: boolean; loaded: boolean; error: string | null; onJobDone: (jobId: string) => void; onChanged: () => void }) {
  // a large import is told by the search bar; its links do not become cards
  const [sending, setSending] = useState(0)
  const [importOpen, setImportOpen] = useState(false)
  const imp = useImport(items, allJobs, connected, sending)
  const jobs = imp ? NO_JOBS : allJobs
  useEffect(() => {
    if (imp) for (const j of allJobs) if (j.state !== "queued" && j.state !== "running") onJobDone(j.id)
  })
  const viewportRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const engine = useRef<Surface | null>(null)
  const els = useRef(new Map<string, HTMLElement>())
  const sticky = useRef<Sticky>(new Map())
  const dyn = useRef(new Map<string, number>())
  // captures that just finished here: their card starts from the picture the read pass showed
  const fresh = useRef(new Set<string>())
  const fitted = useRef(false)
  // which arrangement is on screen: the open set, and what a search put on top
  const arranged = useRef("")
  // written straight to the DOM: as React state it re-rendered every card on every zoom frame
  const zoomLabel = useRef<HTMLButtonElement>(null)
  const layoutRef = useRef<Layout | null>(null)
  const live = useRef<Live>({ select: () => {}, step: () => {}, clearSearch: () => {}, addLinks: async () => false, selected: null, searchActive: false })
  const revealTimer = useRef(0)
  // a capture of an address that is already on the canvas plays on top of its card: job id -> that card
  const overs = useRef(new Map<string, Capture>())
  // how many versions each card stands for, read when the pointer rests on one
  const versionsRef = useRef(new Map<string, number>())
  // the cards with an "N pages" badge: it has the top right, so the pill goes under it
  const badgedRef = useRef(new Set<string>())
  const hovered = useRef<string | null>(null)
  const pill = useRef<HTMLDivElement>(null)
  const pillText = useRef<HTMLSpanElement>(null)
  const placePill = () => {
    const el = pill.current
    const s = engine.current
    if (!el || !s) return
    const id = hovered.current
    const at = id ? (s.positionOf(id) ?? s.targetOf(id)) : null
    const t = id ? s.targetOf(id) : null
    const n = id ? (versionsRef.current.get(id) ?? 0) : 0
    const w = t ? t.w * s.cam.z : 0
    if (!at || !t || n < 2 || w < 90) {
      el.style.display = "none"
      return
    }
    el.style.display = "flex"
    // the badge grows with the zoom, from 8z to 28.5z below the card's top; it is hidden at 0.4 and under
    const below = badgedRef.current.has(id!) && s.cam.z > 0.4 ? Math.max(8, 28.5 * s.cam.z + 6) : 8
    el.style.transform = `translate(${(at.x + t.w) * s.cam.z + s.cam.x - 8}px, ${at.y * s.cam.z + s.cam.y + below}px) translateX(-100%)`
    if (pillText.current) pillText.current.textContent = `${n} versions`
  }
  const [, bump] = useReducer((x: number) => x + 1, 0)

  const [selected, setSelected] = useState<string | null>(null)
  const [help, setHelp] = useState(false)
  // the capture that takes a deleted newest version's place in the panel until the list is refetched
  const standIn = useRef<Capture[]>([])

  // ---------- sets ----------

  // a job that ended may have put its page in a set
  const store = useSets(`${items.length}:` + allJobs.filter((j) => j.state === "done" || j.state === "unchanged").map((j) => j.id).join())
  const sv = useSetsView({ engine, layoutRef, viewportRef, store, items })
  const { opened } = sv
  /** "New set" was pressed: the bar is waiting for its name. */
  const [asking, setAsking] = useState(false)
  /** A set just made from results: its name is offered for change. */
  const [naming, setNaming] = useState(false)
  /** The set being added to. It stays after a card's Add, while the canvas is left as it is. */
  const [target, setTarget] = useState<string | null>(null)
  const [marked, setMarked] = useState<string[]>([])
  const [picking, setPicking] = useState<{ urls: string[]; at: At } | null>(null)
  const [lasso, setLasso] = useState<Box | null>(null)
  // the card under the pointer, and the one just left, whose button fades out
  const [over, setOver] = useState<string | null>(null)
  const [left, setLeft] = useState<string | null>(null)
  const last = useRef<string | null>(null)
  useLayoutEffect(() => {
    setLeft(last.current)
    last.current = over
    const t = window.setTimeout(() => setLeft(null), 120)
    return () => window.clearTimeout(t)
  }, [over])
  // the last place the pointer was: the menu of sets opens from there, whether a click or a key asked for it
  const mouse = useRef({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
  useEffect(() => {
    const track = (e: PointerEvent) => (mouse.current = { x: e.clientX, y: e.clientY })
    window.addEventListener("pointermove", track, true)
    window.addEventListener("pointerdown", track, true)
    return () => {
      window.removeEventListener("pointermove", track, true)
      window.removeEventListener("pointerdown", track, true)
    }
  }, [])
  const pickFor = (urls: string[]) => setPicking({ urls, at: { ...mouse.current } })
  // the ids of the cards that are captures: only these can be selected or added
  const capturesRef = useRef(new Set<string>())

  // ---------- search ----------

  const [text, setText] = useState("")
  const [filter, setFilter] = useState<Filter>({})
  const [facets, setFacets] = useState<Facets>({ fonts: [], colors: [] })
  // what the bar suggests changes only when the library does
  useEffect(() => {
    fetchFacets().then(setFacets, () => {})
  }, [items.length])
  const [search, setSearch] = useState<SearchState<Results>>(idle)
  // the ref is ahead of the render: a request needs its number, and its answer needs to know it is late
  const searchNow = useRef(search)
  const send = (event: SearchEvent<Results>) => {
    const before = searchNow.current
    const after = searchReducer(before, event)
    if (after !== before) setSearch((searchNow.current = after))
    return { late: after === before, seq: after.seq }
  }
  const results = shown(search)
  const searching = isSearching(search)
  // Older versions a search found: captures that are not the newest of their address, so not in `items`.
  // They live only in the results group, and are dropped when the search is cleared.
  const [extra, setExtra] = useState<Capture[]>([])
  const itemsRef = useRef(items)
  itemsRef.current = items
  const searchTimer = useRef(0)
  const camBefore = useRef<ReturnType<Surface["snapshot"]> | null>(null)
  const flyToResults = useRef(false)

  // ---------- what is on the canvas, and in which order ----------

  // Links being added wait for the server's answer, which says which jobs they are; until then
  // a job we cannot place yet stays off the canvas, so it never appears in one place and jumps.
  const adding = useRef(false)
  const slots = useRef(new Map<string, Slot>())
  // a finished job's capture or failure takes the job card's place in the order
  const replaces = useRef(new Map<string, string>())
  const order = useRef<string[]>([])
  // job id -> its place in the order the jobs were submitted in
  const submitted = useRef(new Map<string, number>())

  // A job that is over leaves the card it played on: that card takes back the job's place.
  const release = (jobId: string) => {
    overs.current.delete(jobId)
    slots.current.delete(jobId)
    dyn.current.delete(jobNodeId(jobId))
  }
  const giveBack = (jobId: string) => {
    const there = overs.current.get(jobId)
    if (there) replaces.current.set(there.id, jobNodeId(jobId))
  }
  // cancelled, or forgotten by a server that restarted: the job leaves the list without ending here
  for (const jobId of overs.current.keys())
    if (!allJobs.some((j) => j.id === jobId)) {
      giveBack(jobId)
      release(jobId)
    }

  noteJobs(submitted.current, jobs.map((j) => j.id))
  const visibleJobs = jobs.filter((j) => !adding.current || slots.current.has(j.id))
  versionsRef.current = new Map(items.flatMap((it) => (it.kind === "capture" ? [[it.id, it.versions] as [string, number]] : [])))
  badgedRef.current = new Set(items.flatMap((it) => (it.kind === "capture" && it.pages >= 2 ? [it.id] : [])))
  {
    // the card an address already has is found when its job starts, and remembered: once the new
    // capture is in, the newest card of that address is a different one
    const taken = new Set([...overs.current.values()].map((c) => c.id))
    for (const j of visibleJobs) {
      if (overs.current.has(j.id) || (j.state !== "queued" && j.state !== "running")) continue
      const there = items.find((it): it is Capture => it.kind === "capture" && !taken.has(it.id) && samePage(it.url, j.url))
      if (there) {
        overs.current.set(j.id, there)
        taken.add(there.id)
      }
    }
  }
  for (const j of jobs.filter((j) => j.state !== "unchanged")) for (const real of [j.captureId, j.failureId]) if (real) replaces.current.set(real, jobNodeId(j.id))
  // A finished job's capture is in the list already; its card holds the place until the read pass ends.
  const held = new Set(jobs.filter((j) => j.state !== "unchanged").flatMap((j) => [j.captureId, j.failureId]).filter((id): id is string => !!id))
  for (const j of jobs) {
    const there = overs.current.get(j.id)
    if (there) held.add(there.id)
  }
  const nodes: Node[] = [...visibleJobs.map((job): JobNode => ({ kind: "job", id: jobNodeId(job.id), job })), ...items.filter((it) => !held.has(it.id))]
  const nodeIds = new Set(nodes.map((n) => n.id))
  const extras = extra.filter((c) => !nodeIds.has(c.id) && !items.some((it) => it.id === c.id))
  const byId = new Map<string, Node>([...nodes, ...extras].map((n) => [n.id, n]))
  // a capture that plays over a card stands in for it, so it keeps that card's site and rank
  const cardOf = (id: string) => {
    const n = byId.get(id)!
    return n.kind === "job" ? (overs.current.get(n.job.id) ?? n) : n
  }
  const siteOf = (id: string) => {
    const c = cardOf(id)
    return c.kind === "job" ? c.job.site : c.site
  }

  {
    const present = new Set(byId.keys())
    let next = order.current.slice()
    // a job that plays over a card takes that card's place in the order
    for (const j of visibleJobs) {
      const there = overs.current.get(j.id)
      const at = there ? next.indexOf(there.id) : -1
      if (!there || at < 0 || next.includes(jobNodeId(j.id))) continue
      next[at] = jobNodeId(j.id)
      for (const memo of sticky.current.values()) {
        const c = memo.map.get(there.id)
        if (c != null) memo.map.set(jobNodeId(j.id), c)
      }
    }
    for (const [real, jobId] of replaces.current) {
      if (!present.has(real)) continue
      const i = next.indexOf(jobId)
      if (i >= 0 && !present.has(jobId)) {
        next[i] = real
        for (const memo of sticky.current.values()) {
          const c = memo.map.get(jobId)
          if (c != null) memo.map.set(real, c)
        }
      }
      replaces.current.delete(real)
    }
    next = next.filter((id) => present.has(id))
    const have = new Set(next)
    const added = nodes.filter((n) => !have.has(n.id))
    if (!next.length) next = added.map((n) => n.id)
    else {
      const front: string[] = []
      for (const n of added) {
        const slot = n.kind === "job" ? slots.current.get(n.job.id) : undefined
        if (!slot) {
          front.push(n.id)
          continue
        }
        const at = slot.before ? next.indexOf(slot.before) : -1
        next.splice(at < 0 ? next.length : at, 0, n.id)
        if (slot.col != null) sticky.current.get("all")?.map.set(n.id, slot.col)
      }
      next = [...front, ...next]
    }
    const rankOf = (id: string) => {
      const c = cardOf(id)
      return c.kind === "job" ? pendingRank(submitted.current, c.job.id) : c.kind === "failure" ? c.attemptedAt : c.firstCapturedAt
    }
    // on the first fill every card is new, and the order it came in says where each site is
    next = gatherSites(next, siteOf, rankOf, freshIds(have, added.map((n) => n.id)))
    order.current = next
  }

  // the card each saved address has now: a capture being made over a card stands in for it
  const idOfUrl = new Map(nodes.flatMap((n) => {
    const c = n.kind === "job" ? overs.current.get(n.job.id) : n.kind === "capture" ? n : undefined
    return c ? [[c.url, n.id] as [string, string]] : []
  }))
  const members = (urls: readonly string[]) => urls.flatMap((u) => idOfUrl.get(u) ?? [])
  // where a card's Add goes: the open set, else the one last added to
  const active = opened ? (opened.auto || opened.archived ? undefined : opened) : store.sets.find((x) => x.id === target)
  // an open set gathers in the group a search uses; a search shows instead of it
  const gathered = opened && !results ? members(opened.urls) : []
  const hitIds = results ? results.hits.map((h) => h.id).filter((id) => byId.has(id)) : []
  // searching with a set chosen, the set stays on top and what matches, but is not in it, sits under it
  const split = !!active && !!results
  const inActive = new Set(split ? members(active.urls) : [])
  const matchIds = split ? hitIds.filter((id) => !inActive.has(id)) : []
  const resultIds = split ? [...inActive] : results ? hitIds : gathered
  const inResults = new Set([...resultIds, ...matchIds])
  const emptyId = opened && !opened.auto && !results && !gathered.length ? `empty:${opened.id}` : null
  capturesRef.current = new Set([...byId.values()].flatMap((n) => (n.kind === "capture" ? [n.id] : [])))
  const urlOf = (id: string) => {
    const n = byId.get(id)
    return n?.kind === "capture" ? n.url : null
  }
  const urlsOf = (ids: string[]) => ids.flatMap((id) => urlOf(id) ?? [])

  const partOf = (id: string) => results?.sections?.get(id)
  const heightOf = (n: Node | undefined) => (!n ? 0 : n.kind === "job" ? (dyn.current.get(n.id) ?? (overs.current.get(n.job.id) ? CARD_W * captureRatio(overs.current.get(n.job.id)!) : CARD_W * (1080 / 1280)) + META_H) : n.kind === "failure" ? CARD_W * 0.75 + META_H : CARD_W * (partOf(n.id) ? sectionRatio(partOf(n.id)!) : captureRatio(n)) + META_H)

  const buildLayout = () => {
    const ids = order.current.filter((id) => !inResults.has(id))
    const groups: GroupInput[] = [{ key: "all", label: "", ids, wide: true, total: ids.length, siteOf }]
    // search results, or the open set, flow into one temporary group, in columns like the rest of the canvas
    if (resultIds.length) groups.unshift({ key: "results", label: split ? active.name : results ? (results.label ?? queryLabel(results.q, results.filter)) : opened!.name, ids: resultIds })
    else if (emptyId) groups.unshift({ key: "results", label: opened!.name, ids: [emptyId], total: 0 })
    if (matchIds.length) groups.unshift({ key: "matches", label: `Not in the set${results!.q ? `, matching “${results!.q}”` : results!.filter.type || results!.filter.status ? `: ${queryLabel("", results!.filter)}` : ""}. Click to add`, ids: matchIds })
    return computeLayout(groups, (id) => (isEmptySet(id) ? 160 : heightOf(byId.get(id))), sticky.current)
  }
  const layout = buildLayout()
  layoutRef.current = layout

  // a card that reports a new height (the capture grows as it is read) moves the cards below it
  const relayout = useRef(() => {})
  relayout.current = () => {
    const next = buildLayout()
    layoutRef.current = next
    engine.current?.setTargets(next.rects)
  }
  const onHeight = useRef((id: string, h: number) => {
    if (dyn.current.get(id) === h) return
    dyn.current.set(id, h)
    relayout.current()
  })

  // ---------- surface ----------

  useLayoutEffect(() => {
    const s = new Surface(viewportRef.current!, worldRef.current!)
    engine.current = s
    // for the benchmarks and for inspection; nothing in the app reads it
    Object.assign(window, { __surface: s })
    s.onNodeClick = (id) => live.current.select(id)
    s.onCamera = () => {
      const label = `${Math.round(s.cam.z * 100)}%`
      if (zoomLabel.current && zoomLabel.current.textContent !== label) zoomLabel.current.textContent = label
      placePill()
    }
    s.onHover = (id) => {
      hovered.current = id
      setOver(id)
      placePill()
    }
    s.onSignal = (name) => {
      if (name === "plain-wheel") showTip("wheel", "Scrolling moves the canvas. Hold Ctrl and scroll to zoom where the pointer is.")
      else showTip("drag", "Cards stay where they are. Drag the background to move around.")
    }
    s.onCamera()
    s.onNodeDoubleClick = (id) => {
      if (id.startsWith("label:") || id.startsWith("job:") || isEmptySet(id) || viewportRef.current!.dataset.adding) return
      window.clearTimeout(revealTimer.current)
      setSelected(id)
      requestAnimationFrame(() => {
        const t = s.targetOf(id)
        if (t) s.flyTo(t, 2)
      })
    }
    return () => {
      s.destroy()
      engine.current = null
      fitted.current = false
      arranged.current = ""
    }
  }, [])

  useLayoutEffect(() => {
    const s = engine.current
    if (!s) return
    const arrangement = `${sv.openSet ?? ""}|${results ? `${results.label ?? results.q}|${results.hits.map((h) => h.id).join()}` : ""}`
    if (arrangement !== arranged.current) {
      if (arranged.current && fitted.current) s.rearrange()
      arranged.current = arrangement
    }
    s.sync(els.current)
    s.setTargets(layout.rects)
    if (flyToResults.current) {
      // search answered: the camera goes to the results group
      flyToResults.current = false
      const r = layout.groups.get("results")
      const m = layout.groups.get("matches")
      if (r && m) s.flyTo({ x: Math.min(r.x, m.x), y: r.y, w: Math.max(r.x + r.w, m.x + m.w) - Math.min(r.x, m.x), h: m.y + m.h - r.y })
      else if (r ?? m) s.flyTo((r ?? m)!)
    } else if (!fitted.current && nodes.length) {
      // frame everything once the library has something in it
      s.jumpTo(layout.bounds)
      fitted.current = true
    }
  })

  // Shift+click selects a card, Shift+drag everything in a rectangle
  useEffect(() => {
    let from: [number, number] | null = null
    const at = (e: PointerEvent): [number, number] => {
      const r = viewportRef.current!.getBoundingClientRect()
      return [e.clientX - r.left, e.clientY - r.top]
    }
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (!e.shiftKey || e.button !== 0 || !viewportRef.current!.contains(t) || t.closest("[data-ui]")) return
      // before the canvas takes it for a pan
      e.stopPropagation()
      e.preventDefault()
      from = at(e)
    }
    const box = (e: PointerEvent, start: [number, number]): Box => {
      const [x, y] = at(e)
      return { x: Math.min(x, start[0]), y: Math.min(y, start[1]), w: Math.abs(x - start[0]), h: Math.abs(y - start[1]) }
    }
    const move = (e: PointerEvent) => from && setLasso(box(e, from))
    const up = (e: PointerEvent) => {
      const s = engine.current
      if (!from || !s) return
      const b = box(e, from)
      from = null
      setLasso(null)
      if (b.w < 4 && b.h < 4) {
        const id = s.hit(...at(e))
        if (id && capturesRef.current.has(id)) setMarked((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]))
        return
      }
      const a = s.toWorld(b.x, b.y)
      const z = s.toWorld(b.x + b.w, b.y + b.h)
      const inside = [...layoutRef.current!.rects].filter(([id, r]) => capturesRef.current.has(id) && r.x < z.x && r.x + r.w > a.x && r.y < z.y && r.y + r.h > a.y).map(([id]) => id)
      setMarked((m) => [...new Set([...m, ...inside])])
    }
    window.addEventListener("pointerdown", down, true)
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    return () => {
      window.removeEventListener("pointerdown", down, true)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
    }
  }, [])

  // The real card takes the job card's place, in the same column.
  const jobDone = (job: Job) => {
    // nothing was kept, or it failed: the card it played over comes back where the job was
    if (overs.current.has(job.id) && (job.state === "unchanged" || job.state === "failed")) {
      giveBack(job.id)
      if (job.failureId) replaces.current.delete(job.failureId)
    }
    if (job.state === "done") showTip("details", "Click a card to open its details. The arrow keys step through the captures.")
    if (job.state === "unchanged") {
      // nothing was stored: the address's existing card is where the visit ends
      toast(`Nothing changed since ${versionDate(job.capturedAt ?? 0)}. Not saved.`)
      if (job.captureId) engine.current?.reveal(job.captureId)
    } else {
      const to = job.captureId ?? job.failureId
      if (to) {
        if (job.captureId) fresh.current.add(job.captureId)
      }
    }
    release(job.id)
    onJobDone(job.id)
  }

  // ---------- search ----------

  const clearSearch = () => {
    window.clearTimeout(searchTimer.current)
    send({ type: "clear" })
    setText("")
    setFilter({})
    setExtra([])
    // before the camera is sent back: it moves while nothing is on screen
    if (results) engine.current?.rearrange()
    if (camBefore.current) engine.current?.restore(camBefore.current)
    camBefore.current = null
  }

  const runSearch = (q: string, f: Filter = filter) => {
    window.clearTimeout(searchTimer.current)
    setText(q)
    if (!q.trim() && !hasFilter(f)) return clearSearch()
    setFilter(f)
    camBefore.current ??= engine.current?.snapshot() ?? null
    ;(document.activeElement as HTMLElement | null)?.blur()
    const { seq } = send({ type: "search" })
    // words may wait for a language model to load on the first search; a filter on its own does not
    if (q.trim()) searchTimer.current = window.setTimeout(() => send({ type: "slow", seq }), 2500)
    findHits(q.trim(), f).then(
      async (siteHits) => {
        // a site with a part that answers the words comes first and shows that part; without one it is as before
        const words = [...(f.terms ?? []), q.trim()].join(" ").trim()
        const sections = words ? await searchSections(words).catch(() => new Map<string, SectionHit>()) : new Map<string, SectionHit>()
        // with filters on, only what the filtered search also found
        const narrowed = !!(f.type || f.status || f.terms?.length || f.like?.length)
        const found = new Map(siteHits.map((h) => [h.id, h]))
        for (const id of sections.keys()) if (narrowed && !found.has(id)) sections.delete(id)
        const hits = [...[...sections.keys()].map((id) => found.get(id) ?? { id, score: null }), ...siteHits.filter((h) => !sections.has(h.id))]

        // a hit can be an older version of an address: its card comes with the results
        const known = new Set(itemsRef.current.map((it) => it.id))
        const older = await fetchCapturesById(hits.map((h) => h.id).filter((id) => !known.has(id))).catch(() => [])
        if (send({ type: "found", seq, results: { q: q.trim(), hits, filter: f, sections } }).late) return
        window.clearTimeout(searchTimer.current)
        flyToResults.current = hits.length > 0
        setExtra(older)
      },
      () => {
        if (send({ type: "failed", seq }).late) return
        toast("The search did not work. Is the server running?")
        clearSearch()
      }
    )
  }

  /** Words, chips and filters are answered by search; "like" chips by likeness; together, only what both find. */
  const findHits = async (q: string, f: Filter) => {
    const words = [...(f.terms ?? []), q].join(" ").trim()
    const found = words || f.type || f.status ? await searchLibrary(words, f) : null
    if (!f.like?.length) return found ?? []
    const near = new Map<string, number>()
    const lists = await Promise.all(f.like.map((l) => fetchSimilar(l.id)))
    // several captures: close to any of them counts, close to more of them comes first
    for (const hit of lists.flat()) near.set(hit.id, (near.get(hit.id) ?? 0) + (hit.score ?? 0))
    if (found) return found.filter((h) => near.has(h.id))
    return [...near].sort((a, b) => b[1] - a[1]).map(([id, score]) => ({ id, score }))
  }

  // "More like this" gathers in the same group as a search, and clears the same way.
  const showSimilar = (id: string, name: string) => {
    window.clearTimeout(searchTimer.current)
    setText("")
    setFilter({})
    const before = camBefore.current ?? engine.current?.snapshot() ?? null
    const { seq } = send({ type: "similar" })
    // nothing to show for it: if no search was on screen either, its camera is not one to go back to
    const nothing = (say: string) => {
      if (send({ type: "similarNothing", seq }).late) return
      if (searchNow.current.at === "idle") camBefore.current = null
      toast(say)
    }
    fetchSimilar(id).then(
      async (hits) => {
        const known = new Set(itemsRef.current.map((it) => it.id))
        const older = await fetchCapturesById(hits.map((h) => h.id).filter((i) => !known.has(i))).catch(() => [])
        if (!hits.length) return nothing(`Nothing saved looks like ${name}`)
        if (send({ type: "similarFound", seq, results: { q: "", hits, filter: {}, label: `Like ${name}` } }).late) return
        camBefore.current = before
        flyToResults.current = true
        setExtra(older)
      },
      () => nothing("Could not look for similar sites. Is the server running?")
    )
  }

  // ---------- adding ----------

  // Several links at once land side by side around the spot, each taking the place of the card nearest to it.
  /** True when the server took at least one of the links. */
  const addLinks = async (links: string[], at?: { x: number; y: number }, into?: string): Promise<boolean> => {
    const s = engine.current
    if (!s || !links.length) return false
    if (adding.current) {
      toast("Still adding the last links. Add these again in a moment.")
      return false
    }
    const p = at ?? s.centerWorld()
    const perRow = Math.min(links.length, 6)
    const ungrouped = order.current.filter((id) => !inResults.has(id))
    const wanted: Slot[] = links.map((_, i) => {
      const point = { x: p.x + ((i % perRow) - (perRow - 1) / 2) * (CARD_W + 22), y: p.y }
      const slot = layoutRef.current && nearestSlot(layoutRef.current, new Map([["all", ungrouped]]), point)
      return { before: slot ? (ungrouped[slot.index] ?? null) : null, col: slot?.col }
    })
    adding.current = true
    setSending(links.length)
    try {
      // while a set is being filled, what is added joins it: the server does that when the page is saved
      const set = into ?? active?.id
      const { jobs: made, rejected, capped, error } = await startCaptures(links, set)
      // an address with no room for another version is saved already, so it joins at once
      const there = items.flatMap((it) => (it.kind === "capture" && capped.some((u) => samePage(it.url, u)) ? [it.url] : []))
      if (set && there.length) store.put(set, there, true)
      const taken = links.map((_, i) => i).filter((i) => !rejected.includes(links[i]!))
      made.forEach((job, k) => slots.current.set(job.jobId, wanted[taken[k] ?? 0] ?? { before: null }))
      if (error && !rejected.length && !capped.length) toast(error)
      if (rejected.length) toast(rejected.length > 3 ? `${rejected.length} of those are not web links` : `Not a web link: ${rejected.join(", ")}`)
      if (capped.length) toast(`${capped.length > 3 ? `${capped.length} addresses` : capped.map(hostOf).join(", ")} already has the most versions the library keeps. Delete some from its history first.`)
      if (made.length > 1 && made.length <= CARDS_UP_TO) toast(`Capturing ${made.length} links`)
      return made.length > 0
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not start the capture. Is the server running?")
      return false
    } finally {
      adding.current = false
      setSending(0)
      bump()
    }
  }

  // ---------- selection ----------

  // The details open at once. Only the pan that brings the card into view waits, until the
  // canvas has narrowed to make room for the panel, and so that a double-click still finds the card under the pointer.
  // the capture that was made on top of the card the panel is showing takes its place in the panel
  useEffect(() => {
    for (const j of jobs) {
      const there = overs.current.get(j.id)
      if (there && j.state === "done" && j.captureId && selected === there.id) setSelected(j.captureId)
    }
  }, [jobs, selected])

  const select = (id: string | null) => {
    if (id && (id.startsWith("job:") || isEmptySet(id))) return
    // a click on a found card that is not in the set puts it in
    const url = id && split && matchIds.includes(id) ? urlOf(id) : null
    if (url) return store.put(active!.id, [url], true)
    window.clearTimeout(revealTimer.current)
    const next = id && id === selected ? null : id
    setSelected(next)
    if (next) revealTimer.current = window.setTimeout(() => engine.current?.reveal(next), 260)
  }
  // the order the captures read in, for the arrows and "3 of 47"
  const rest = order.current.filter((id) => !inResults.has(id) && !id.startsWith("job:"))
  const flat = [...resultIds, ...matchIds, ...rest]
  const step = (dir: 1 | -1) => {
    const next = flat[flat.indexOf(selected ?? "") + dir]
    if (!next) return
    setSelected(next)
    requestAnimationFrame(() => engine.current?.reveal(next, STEP_RATE))
  }
  /** Selects a capture and flies to its card. */
  const jumpTo = (id: string) => {
    window.clearTimeout(revealTimer.current)
    setSelected(id)
    requestAnimationFrame(() => {
      const t = engine.current?.targetOf(id)
      if (t) engine.current!.flyTo(t)
    })
  }
  live.current = { select, step, clearSearch, addLinks, selected, searchActive: isActive(search) }
  /** The panel of a failed capture stays until the server has done what was asked. */
  const onFailure = (f: Failure, asked: Promise<void>) =>
    void asked.then(
      () => {
        setSelected((now) => (now === f.id ? null : now))
        onChanged()
      },
      () => toast("That did not work. Is the server running?")
    )
  const openTheSet = (id: string | null) => {
    setText("")
    if (live.current.searchActive) clearSearch()
    // a page type or an archived set cannot be added to, so it never becomes the set being filled
    if (id) setTarget(id.startsWith("auto:") ? null : id)
    setNaming(false)
    setSelected(null)
    setMarked([])
    sv.closeMenu()
    sv.setOpenSet(id)
  }
  // Escape, for what sets put on the canvas: one step at a time, after the details and the search
  const back = useRef((): boolean => false)
  back.current = () => {
    if (marked.length) setMarked([])
    else if (live.current.selected || live.current.searchActive) return false
    else if (sv.menu) sv.closeMenu()
    else if (sv.openSet) {
      sv.setOpenSet(null)
      setTarget(null)
    } else if (target) setTarget(null)
    else return false
    return true
  }
  /** S: the selected cards, else the open one, else the one pointed at. */
  const pick = useRef(() => {})
  pick.current = () => {
    const urls = urlsOf(marked.length ? marked : [selected ?? hovered.current ?? ""])
    if (urls.length) pickFor(urls)
    else showTip("sets", "Point at a card, or Shift+click a few, then press S.")
  }
  const panelItem = selected ? (items.find((it) => it.id === selected) ?? extras.find((c) => c.id === selected) ?? standIn.current.find((c) => c.id === selected)) : undefined
  // the panel reads the site's other pages again when its saved captures or open jobs change;
  // every job, a large import's included, which has no cards but still takes the addresses it holds
  const panelSite = panelItem?.kind === "capture" ? panelItem.site : null
  const siteKey = panelSite == null ? "" : [...items.flatMap((it) => (it.kind === "capture" && it.site === panelSite ? [it.id] : [])), ...allJobs.flatMap((j) => (j.site === panelSite && (j.state === "queued" || j.state === "running") ? [j.id] : []))].join(",")
  useEffect(() => engine.current?.select(selected), [selected])

  // ---------- keys, paste, drop ----------

  useEffect(() => {
    const typing = () => /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? "")
    const barField = () => document.querySelector<HTMLInputElement>("[data-slot=command-input]")
    const openBar = () => barField()?.focus()
    // A dialog over the canvas has the keys and the clipboard. The target is asked too: the Escape
    // that closes a dialog can arrive here after it is gone.
    const inDialog = (e: Event) => !!(e.target as Element).closest?.("[data-slot=dialog-content]") || !!document.querySelector("[data-slot=dialog-content][data-state=open]")
    const onKey = (e: KeyboardEvent) => {
      const s = engine.current
      // a dialog, menu or popover answers its own keys
      if (!s || e.defaultPrevented || inDialog(e) || (e.target as HTMLElement).closest?.("[role=dialog],[role=menu]")) return
      if (e.key === "Escape") {
        if (typing()) (document.activeElement as HTMLElement).blur()
        else if (back.current()) return
        else if (live.current.selected) live.current.select(null)
        else if (live.current.searchActive) live.current.clearSearch()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        // the same keys close it again
        return document.activeElement === barField() ? barField()?.blur() : openBar()
      }
      if (typing() || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key.toLowerCase() === "s") {
        e.preventDefault()
        pick.current()
      } else if (e.key === "?") {
        e.preventDefault()
        setHelp((h) => !h)
      } else if (e.key === "/") {
        e.preventDefault()
        openBar()
      } else if (e.key === "f" && layoutRef.current) s.flyTo(layoutRef.current.bounds)
      else if (e.key === "+" || e.key === "=") s.zoomBy(1.4)
      else if (e.key === "-") s.zoomBy(1 / 1.4)
      else if (live.current.selected && (e.key === "ArrowRight" || e.key === "ArrowLeft")) live.current.step(e.key === "ArrowRight" ? 1 : -1)
    }
    const onPaste = (e: ClipboardEvent) => {
      const s = engine.current
      if (!s || typing() || inDialog(e)) return
      if (e.clipboardData?.files.length) return void toast(fileRefusal([...e.clipboardData.files].map((f) => f.name), "Paste"))
      const [sx, sy] = s.pointer ?? [s.viewport.clientWidth / 2, s.viewport.clientHeight / 2]
      const { links, only } = parseLinks((e.clipboardData?.getData("text") ?? "").trim())
      if (!only) return void toast("The clipboard does not hold a link")
      e.preventDefault()
      void live.current.addLinks(links, s.toWorld(sx, sy))
    }
    document.addEventListener("keydown", onKey)
    document.addEventListener("paste", onPaste)
    return () => {
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("paste", onPaste)
    }
  }, [])

  // ---------- over the cards ----------

  // what is drawn over a card goes where the card is now, in the very frame the canvas draws it
  const follow = useRef(() => {})
  follow.current = () => {
    const e = engine.current
    if (!e) return
    const { x, y, z } = e.cam
    const px = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio
    viewportRef.current!.querySelectorAll<HTMLElement>("[data-follow]").forEach((el) => {
      const id = el.dataset.follow!
      const t = e.targetOf(id)
      const at = e.positionOf(id) ?? t
      if (!t || !at) return
      if (!el.classList.contains("card-add")) {
        el.style.width = `${t.w}px`
        el.style.height = `${t.h - META_H}px`
        el.style.transform = `translate(${at.x}px, ${at.y}px)`
        return
      }
      // on the screen, edge to edge with the picture, half a pixel past it so no light edge shows
      const left = px(x + at.x * z - 0.5)
      const top = px(y + at.y * z - 0.5)
      const height = px(y + (at.y + t.h - META_H) * z + 0.5) - top
      el.style.width = `${px(x + (at.x + t.w) * z + 0.5) - left}px`
      el.style.height = `${height}px`
      el.style.borderRadius = `${8 * z}px`
      // a card taller than the view keeps its button on screen, above the bar at the bottom
      el.style.setProperty("--lift", `${Math.max(0, Math.min(top + height - (viewportRef.current!.clientHeight - 72), height - 44))}px`)
      el.style.transform = `translate(${left}px, ${top}px)`
    })
  }
  useLayoutEffect(() => {
    if (engine.current) engine.current.onFrame = () => follow.current()
  }, [])
  // what has just been rendered is placed before it is seen
  useLayoutEffect(() => follow.current())

  // marks: what is selected, what the set being filled has, and what a set pointed at in the menu holds
  const marks: Mark[] = nodes.flatMap((n): Mark[] => {
    if (n.kind !== "capture" || !layout.rects.has(n.id)) return []
    const tick = marked.includes(n.id)
    const peeked = !!sv.peeked?.urls.includes(n.url)
    const kept = !opened && !results && !!active?.urls.includes(n.url)
    const cls = tick || kept || peeked ? "ring" : sv.peeked ? "dim" : null
    return cls ? [{ id: n.id, cls, tick }] : []
  })
  /** Add, or Added, on the card pointed at; "Added" stays on the cards of the set being filled. */
  const cardBars = () =>
    opened?.archived || marked.length
      ? null
      : [...capturesRef.current].map((id) => {
          const url = urlOf(id)
          if (!layout.rects.has(id) || !url) return null
          const has = !!active?.urls.includes(url)
          const hovering = id === over
          const leaving = !hovering && id === left
          // what a search found can be added, and what the set being filled has says so
          const resting: BarState | null = split && matchIds.includes(id) ? "add" : has && !opened && !results ? "added" : null
          const state: BarState | null = hovering || (leaving && !resting) ? (has ? "added" : "add") : resting
          if (!state) return null
          const put = (on: boolean) => {
            store.put(active!.id, [url], on)
            toast(on ? `Added to “${active!.name}”` : `Removed from “${active!.name}”`, { id: "set-put", action: { label: "Undo", onClick: () => store.put(active!.id, [url], !on) } })
          }
          return (
            <CardBar
              key={`bar:${id}`}
              id={id}
              state={state}
              leaving={leaving && !resting}
              set={hovering ? active?.name : undefined}
              onPress={() => (active ? put(!has) : pickFor([url]))}
              onChoose={active && hovering ? () => pickFor([url]) : undefined}
            />
          )
        })
  const actionsOnTitle = !results && !!opened && (!!opened.auto || opened.archived)
  const covers = (urls: readonly string[]) => members(urls).flatMap((id) => {
    const c = cardOf(id)
    return c.kind === "capture" ? [`${imageBase(c.id)}?w=240`] : []
  })

  // ---------- sets in the bar ----------

  const captured = items.flatMap((it) => (it.kind === "capture" ? [it] : []))
  const leaveSet = () => {
    sv.setOpenSet(null)
    setTarget(null)
  }
  const makeSet = (name: string, urls: string[]) => {
    const id = store.create(name, urls)
    if (urls.length) openTheSet(id)
    else {
      // nothing in it yet: opening it would hide what could go in
      sv.setOpenSet(null)
      setTarget(id)
    }
    const undo = () => {
      store.remove(id)
      leaveSet()
    }
    toast(urls.length ? `Saved ${urls.length} ${urls.length === 1 ? "page" : "pages"} as a set` : `New set “${name}”. Point at a card to add it.`, { action: { label: "Undo", onClick: undo } })
  }
  const barSets: BarSets = {
    list: savedOnly(store.sets, captured),
    current: active ? savedOnly([active], captured)[0]! : null,
    results: results ? urlsOf(hitIds) : [],
    suggestions: active ? suggestPages(active, captured) : [],
    options: active ? filterOptions(captured.filter((c) => !active.urls.includes(c.url))).filter((o) => o.dim === "type") : [],
    naming,
    named: () => setNaming(false),
    rename: store.rename,
    enter: openTheSet,
    leave: () => {
      if (live.current.searchActive) clearSearch()
      leaveSet()
    },
    create: (name, urls) => {
      makeSet(name, urls)
      // kept from a search: the name is a guess, so it is offered for change at once
      setNaming(urls.length > 0)
    },
    add: (id, urls) => {
      const set = store.sets.find((x) => x.id === id)
      if (!set) return
      const more = urls.filter((u) => !set.urls.includes(u))
      if (!more.length) return void toast(`Already in “${set.name}”`)
      store.put(id, more, true)
      toast(`Added ${more.length} ${more.length === 1 ? "page" : "pages"} to “${set.name}”`, { action: { label: "Undo", onClick: () => store.put(id, more, false) } })
    },
    toggle: (id, url) => store.put(id, [url], !store.sets.find((x) => x.id === id)?.urls.includes(url)),
    captureInto: (id, links) => void addLinks(links, undefined, id).then((taken) => taken || setText((now) => now || links.join(" "))),
    asking,
    cancelNew: () => setAsking(false),
    // a name the person typed is not offered for change; cards already selected start the set
    submitNew: (name) => {
      setAsking(false)
      makeSet(name, urlsOf(marked))
      setMarked([])
    },
  }

  // ---------- render ----------

  const failureOf = (job: Job): Failure | undefined => items.find((it): it is Failure => it.kind === "failure" && it.id === job.failureId)
  // what the bar can go to by name: one entry per capture
  const jumpItems: JumpItem[] = items.flatMap((it) => (it.kind === "capture" ? [{ id: it.id, title: titleOf(it), sub: readableHost(hostOf(it.url)), address: it.url, thumb: `${imageBase(it.id)}?w=120` }] : []))

  return (
    <div className="flex min-h-0 flex-1">
      <div
        ref={viewportRef}
        data-adding={split ? "1" : undefined}
        className="cv"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          if (e.dataTransfer.files.length) return void toast(fileRefusal([...e.dataTransfer.files].map((f) => f.name), "Drop"))
          const dropped = (e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain") || "").replace(/^#.*$/gm, "")
          const { links, only } = parseLinks(dropped)
          if (!only && !looksLikeUrl(dropped.split("\n")[0] ?? "")) return void toast("That is not a link")
          const r = viewportRef.current!.getBoundingClientRect()
          void addLinks(only ? links : [dropped.split("\n")[0]!.trim()], engine.current!.toWorld(e.clientX - r.left, e.clientY - r.top))
        }}
      >
        <div ref={worldRef} className="cv-world">
          {layout.labels.map((l) => {
            const wide = l.key === "results" && actionsOnTitle
            return (
              <div key={l.id} className={`cv-node cv-label${wide ? " set-wide" : ""}`} style={{ width: wide ? layout.groups.get(l.key)?.w : "max-content" }} ref={(el) => void (el ? els.current.set(l.id, el) : els.current.delete(l.id))}>
                <div>
                  <strong>{l.text}</strong>
                  <span>{l.count}</span>
                  {wide && (
                    <TitleActions
                      set={opened!}
                      store={store}
                      onClose={() => openTheSet(null)}
                      onSave={() => {
                        const id = store.create(opened!.name, opened!.urls)
                        openTheSet(id)
                        toast(`Saved ${opened!.urls.length} pages as your own set`, { action: { label: "Undo", onClick: () => { store.remove(id); sv.setOpenSet(null) } } })
                      }}
                    />
                  )}
                </div>
              </div>
            )
          })}
          {[...nodes, ...extras.filter((c) => inResults.has(c.id))].map((n) => (
            <div key={n.id} data-node={n.id} className="cv-node" ref={(el) => void (el ? els.current.set(n.id, el) : els.current.delete(n.id))}>
              {n.kind === "job" ? (
                <GeneratingCard job={n.job} failure={failureOf(n.job)} connected={connected} from={overs.current.get(n.job.id) && { capture: overs.current.get(n.job.id)!, height: CARD_W * captureRatio(overs.current.get(n.job.id)!) }} onHeight={onHeight.current} onDone={jobDone} />
              ) : n.kind === "failure" ? (
                <FailedCard failure={n} selected={selected === n.id} />
              ) : (
                <CaptureCard capture={n} selected={selected === n.id} first={fresh.current.has(n.id) ? `${imageBase(n.id)}?w=480` : undefined} part={partOf(n.id)} />
              )}
            </div>
          ))}
          {emptyId && (
            <div key={emptyId} className="cv-node" ref={(el) => void (el ? els.current.set(emptyId, el) : els.current.delete(emptyId))}>
              <div className="set-empty">{opened!.archived ? "No saved pages in this set." : "Nothing here yet. Add pages to this set from the canvas, or paste a link."}</div>
            </div>
          )}
          <CardMarks marks={marks} />
        </div>
        <div className="cv-over">{cardBars()}</div>
        {lasso && <Lasso box={lasso} />}
        {marked.length > 0 && <SelectionBar count={marked.length} onSets={() => pickFor(urlsOf(marked))} onClear={() => setMarked([])} />}
        {picking && <SetPicker store={store} urls={picking.urls} at={picking.at} covers={(x) => covers(x.urls)} onUsed={setTarget} onClose={() => setPicking(null)} />}

        <OmniBar
          {...(imp ? { queue: (barOpen: boolean, onJump: (id: string) => void) => <ImportStatus imp={imp} expanded={importOpen} barOpen={barOpen} onExpand={setImportOpen} onJump={onJump} onChanged={onChanged} /> } : {})}
          sets={barSets}
          text={text}
          filter={filter}
          status={{ searching, active: isActive(search), q: searching ? text.trim() : (results?.q ?? ""), count: results ? hitIds.length : 0, slow: isSlow(search) }}
          jump={jumpItems}
          options={filterOptions(items)}
          total={items.length}
          facets={facets}
          onFilter={setFilter}
          onStuck={() => showTip("bar", "Type words like “dark saas” or “docs”, or paste a link to capture it. “Show only” lists what you can filter by.")}
          onText={setText}
          onSearch={runSearch}
          onClear={clearSearch}
          // links the server did not take go back in the bar, unless something else was typed since
          onCapture={(links) => void addLinks(links).then((taken) => taken || setText((now) => now || links.join(" ")))}
          onJump={jumpTo}
          onCommand={(key) => {
            const s = engine.current
            if (key === "fit") {
              if (layoutRef.current) s?.flyTo(layoutRef.current.bounds)
            } else if (key === "zoom100") s?.zoomBy(1 / s.cam.z)
            else if (key === "clear") clearSearch()
          }}
        />

        {/* what this is and how much is in it: a label on the canvas, not a bar above it */}
        <div className="pointer-events-none absolute top-4 left-4 flex items-baseline gap-2.5 text-sm">
          <span className="font-semibold tracking-tight">Design Extractor</span>
          {error && <span className="text-muted-foreground">{error}</span>}
        </div>

        <div data-ui className="absolute top-4 right-4 flex items-center gap-0.5 rounded-lg border border-input bg-background p-0.5">
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={sv.menu}
            className={sv.menu ? "bg-secondary" : "text-muted-foreground"}
            onClick={() => {
              setSelected(null)
              if (sv.menu) sv.closeMenu()
              else sv.setMenu(true)
            }}
          >
            <Layers /> Sets
          </Button>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
          {sv.menu && (
            <SetsMenu
              store={store}
              auto={sv.auto}
              current={sv.openSet}
              covers={(x) => covers(x.urls)}
              onPick={openTheSet}
              onPeek={sv.setPeek}
              onNew={() => {
                sv.closeMenu()
                sv.setOpenSet(null)
                // what was typed for a search is not the name
                setText("")
                setAsking(true)
                window.setTimeout(() => document.querySelector<HTMLInputElement>("[data-slot=command-input]")?.focus(), 0)
              }}
            />
          )}
          <Button variant="ghost" size="icon-sm" aria-label="Zoom out" title="Zoom out (-)" onClick={() => {
              engine.current?.zoomBy(1 / 1.4)
              showTip("ctrl-zoom", "Ctrl + scroll zooms where the pointer is. The buttons zoom at the centre.")
            }}>
            <Minus />
          </Button>
          <button ref={zoomLabel} className="w-12 text-center text-xs text-muted-foreground tabular-nums hover:text-foreground" title="Zoom to 100%" onClick={() => engine.current?.zoomBy(1 / engine.current.cam.z)} />
          <Button variant="ghost" size="icon-sm" aria-label="Zoom in" title="Zoom in (+)" onClick={() => {
              engine.current?.zoomBy(1.4)
              showTip("ctrl-zoom", "Ctrl + scroll zooms where the pointer is. The buttons zoom at the centre.")
            }}>
            <Plus />
          </Button>
          <Button variant="ghost" size="sm" className="text-muted-foreground" title="Fit everything (F)" onClick={() => layoutRef.current && engine.current?.flyTo(layoutRef.current.bounds)}>
            Fit
          </Button>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
          <Popover open={help} onOpenChange={setHelp}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Keyboard shortcuts" title="Shortcuts (?)" className="text-muted-foreground">
                ?
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80">
              <h3 className="mb-2 text-[13px] font-medium">Shortcuts</h3>
              <ul className="flex flex-col gap-1.5 text-xs">
                {SHORTCUTS.map(([keys, what]) => (
                  <li key={what} className="flex items-center gap-2">
                    <span className="flex shrink-0 gap-1">
                      {keys.map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </span>
                    <span className="text-muted-foreground">{what}</span>
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
        </div>

        {/* how many versions a card stands for, while the pointer is on it */}
        <div ref={pill} aria-hidden style={{ display: "none" }} className="pointer-events-none absolute top-0 left-0 z-10 items-center gap-1 rounded bg-[rgba(20,20,20,0.86)] px-1.5 py-0.5 text-[11px] font-medium shadow-[0_0_0_1px_rgba(255,255,255,0.14)]">
          <Layers className="size-3" />
          <span ref={pillText} />
        </div>

        {loaded && error && !nodes.length && !imp && (
          <div role="alert" className="absolute top-[44%] left-1/2 max-w-sm -translate-x-1/2 -translate-y-1/2">
            <h2 className="text-xl font-medium tracking-tight">Could not load your library</h2>
            <p className="mt-1.5 text-muted-foreground">Nothing is lost. Check that the server is running; this keeps trying.</p>
          </div>
        )}

        {loaded && !error && !nodes.length && !imp && (
          <div className="absolute top-[44%] left-1/2 max-w-sm -translate-x-1/2 -translate-y-1/2">
            <h2 className="text-xl font-medium tracking-tight">Paste a link anywhere</h2>
            <p className="mt-1.5 text-muted-foreground">Copy a site's address and press Ctrl+V. You watch it being visited and read, right where you put it. Or type an address in the bar below.</p>
          </div>
        )}
      </div>

      {panelItem && (
        <CapturePanel
          item={panelItem}
          sets={panelItem.kind === "capture" ? { store, url: panelItem.url, covers: (s) => covers(s.urls), onPick: () => pickFor([panelItem.url]) } : undefined}
          section={partOf(panelItem.id)}
          position={flat.includes(panelItem.id) ? `${flat.indexOf(panelItem.id) + 1} of ${flat.length.toLocaleString("en-US")}` : ""}
          onClose={() => select(null)}
          onStep={step}
          onSimilar={showSimilar}
          onRetry={(f) => onFailure(f, retryFailure(f.id))}
          siteKey={siteKey}
          onOpenPage={jumpTo}
          onAddPages={(urls) => addLinks(urls)}
          capturing={[...overs.current.entries()].some(([jid, there]) => there.id === panelItem.id && jobs.some((j) => j.id === jid))}
          onRemoved={(id, next) => {
            // an older version a search brought up is not in the list, so nothing else would take it away
            setExtra((all) => all.filter((c) => c.id !== id))
            if (id !== selected) return onChanged()
            if (!next) {
              setSelected(null)
              return onChanged()
            }
            // the newest of the address that is left takes its place in the panel
            void fetchCapturesById([next]).then((more) => {
              standIn.current = more
              setSelected(next)
              onChanged()
            }, onChanged)
          }}
          onRemove={(f) => {
            onFailure(f, removeFailure(f.id))
          }}
        />
      )}
    </div>
  )
}
