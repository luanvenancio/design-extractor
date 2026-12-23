// The infinite canvas: captures in one ungrouped field (or grouped by page type), no
// dragging, nothing overlaps. React decides WHAT is on the canvas; the Surface decides how
// it moves and draws.
import { useLayoutEffect, useEffect, useReducer, useRef, useState } from "react"
import { Layers, Minus, Plus } from "lucide-react"
import { toast } from "sonner"

import { Surface } from "./engine"
import { CARD_W, META_H, computeLayout, nearestSlot, type GroupInput, type Layout, type Sticky } from "./layout"
import { OmniBar, type BarSets, type JumpItem } from "./OmniBar"
import { freshIds, gatherSites, noteJobs, pendingRank } from "./sites"
import { CaptureCard, FailedCard, GeneratingCard, captureRatio } from "@/components/cards"
import { CapturePanel } from "@/components/CapturePanel"
import { ImportStatus } from "@/components/ImportStatus"
import { versionDate } from "@/components/VersionHistory"
import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { fetchCapturesById, fetchFacets, fetchSimilar, hostOf, imageBase, removeFailure, retryFailure, searchLibrary, startCaptures, titleOf, type Capture, type Facets, type Failure, type Item, type Job } from "@/lib/api"
import { fileRefusal } from "@/lib/links"
import { GROUPS } from "@/lib/groups"
import { CARDS_UP_TO, useImport } from "@/lib/use-import"
import { filterOptions, hasFilter, looksLikeUrl, parseLinks, queryLabel, samePage, type Filter } from "@/lib/omni"
import { showTip } from "@/lib/tips"
import { PanelSets, Picker, SelectionBar, SetsShelf, TitleActions } from "@/sets/Sets"
import { CardBar, type BarState } from "@/sets/CardBar"
import { useSets, type CSet } from "@/sets/store"
import "@/sets/sets.css"

/** A capture being made, as a node on the canvas. Its id is `job:` + the job's. */
type JobNode = { kind: "job"; id: string; job: Job }
type Node = Item | JobNode
/** An empty set still has a place on the canvas. */
const isExtraId = (id: string) => id.startsWith("empty:")
const urlKey = (n: Node | undefined) => (n?.kind === "capture" ? n.url : null)
type Results = { q: string; hits: { id: string; score: number | null }[]; filter: Filter; /** set when the group is "more like" a capture, not a search */ label?: string }
/** Where a link the person added should land: before this card, in this column. */
type Slot = { before: string | null; col?: number | undefined }

const jobNodeId = (jobId: string) => `job:${jobId}`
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
  [["Esc"], "Go back one level, or clear the search"],
]

// The first-time hint goes away for good once the person has searched or added a link.
const HINT_KEY = "design-extractor.hint-seen"
const hintSeen = () => {
  try {
    return localStorage.getItem(HINT_KEY) === "1"
  } catch {
    return false
  }
}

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
  const fitted = useRef("")
  // written straight to the DOM: as React state it re-rendered every card on every zoom frame
  const zoomLabel = useRef<HTMLButtonElement>(null)
  const layoutRef = useRef<Layout | null>(null)
  const live = useRef({ select: (_id: string | null) => {}, step: (_dir: 1 | -1) => {}, clearSearch: () => {}, addLinks: async (_links: string[], _at?: { x: number; y: number }) => false, selected: null as string | null, searchActive: false })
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
    const below = (badgedRef.current.has(id!) && s.cam.z > 0.4 ? Math.max(8, 28.5 * s.cam.z + 6) : 8)
    el.style.transform = `translate(${(at.x + t.w) * s.cam.z + s.cam.x - 8}px, ${at.y * s.cam.z + s.cam.y + below}px) translateX(-100%)`
    if (pillText.current) pillText.current.textContent = `${n} versions`
  }
  const [, bump] = useReducer((x: number) => x + 1, 0)

  const [selected, setSelected] = useState<string | null>(null)
  const [help, setHelp] = useState(false)
  const [hint, setHint] = useState(() => !hintSeen())
  const dismissHint = () => {
    setHint(false)
    try {
      localStorage.setItem(HINT_KEY, "1")
    } catch {
      // private window: the hint comes back next time
    }
  }
  // the capture that takes a deleted newest version's place in the panel until the list is refetched
  const standIn = useRef<Capture[]>([])
  // ---------- sets (prototype) ----------

  const store = useSets(items)
  const [menu, setMenu] = useState(false)
  const [over, setOver] = useState<string | null>(null)
  const [left, setLeft] = useState<string | null>(null)
  const last = useRef<string | null>(null)
  useLayoutEffect(() => {
    setLeft(last.current)
    last.current = over
    const t = window.setTimeout(() => setLeft(null), 120)
    return () => window.clearTimeout(t)
  }, [over])
  /** "New set" was pressed: the bar is waiting for its name */
  const [asking, setAsking] = useState(false)
  const [openSet, setOpenSet] = useState<string | null>(null)
  const [peek, setPeek] = useState<string | null>(null)
  const [marked, setMarked] = useState<string[]>([])
  const [picking, setPicking] = useState<{ urls: string[]; at: { x: number; y: number } } | null>(null)
  // the last place the pointer was: a menu opens from there, whether a click or a key asked for it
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
  const [lasso, setLasso] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  /** the set being added to. It stays after a card's Add, while the canvas is left as it is */
  const [target, setTarget] = useState<string | null>(null)
  const joinOnDone = useRef(new Map<string, string>())
  const capturesRef = useRef(new Set<string>())

  // ---------- search ----------

  const [text, setText] = useState("")
  const [filter, setFilter] = useState<Filter>({})
  const [facets, setFacets] = useState<Facets>({ fonts: [], colors: [] })
  // what the bar suggests changes only when the library does
  useEffect(() => {
    fetchFacets().then(setFacets, () => {})
  }, [items.length])
  const [results, setResults] = useState<Results | null>(null)
  const [searching, setSearching] = useState(false)
  const [slowNote, setSlowNote] = useState(false)
  // Older versions a search found: captures that are not the newest of their address, so not in `items`.
  // They live only in the results group, and are dropped when the search is cleared.
  const [extra, setExtra] = useState<Capture[]>([])
  const itemsRef = useRef(items)
  itemsRef.current = items
  const searchSeq = useRef(0)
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

  // every page type that has pages, as a set the app keeps up to date
  const autoSets: CSet[] = GROUPS.filter((g) => !["other", "blocked", "failed", "capturing"].includes(g.key)).map((g) => ({ id: "auto:" + g.key, name: g.label, auto: true, urls: items.flatMap((it) => (it.kind === "capture" && it.status !== "blocked" && it.pageType === g.key ? [it.url] : [])) })).filter((x) => x.urls.length)
  const opened = [...store.sets, ...store.archived, ...autoSets].find((x) => x.id === openSet)
  const idOfUrl = new Map(nodes.flatMap((n) => (n.kind === "capture" ? [[n.url, n.id] as [string, string]] : [])))
  const members = (urls: string[]) => urls.flatMap((u) => idOfUrl.get(u) ?? [])
  const gathered = opened && !results ? members(opened.urls) : []
  capturesRef.current = new Set([...byId.values()].flatMap((n) => (n.kind === "capture" ? [n.id] : [])))
  // the open set is where things are added; a search still looks everywhere
  const active = opened?.archived || opened?.auto ? undefined : (opened ?? store.sets.find((x) => x.id === target))
  const adding$ = !!active
  const hitIds = results ? results.hits.map((h) => h.id).filter((id) => byId.has(id)) : []
  // while searching inside a set, the set stays on top and what matches, but is not in it, sits under it
  const split = adding$ && !!results
  const inOpen = new Set(active ? members(active.urls) : [])
  const matchIds = split ? hitIds.filter((id) => !inOpen.has(id)) : []
  const resultIds = split ? members(active!.urls) : results ? hitIds : gathered
  const inResults = new Set([...resultIds, ...matchIds])

  const heightOf = (n: Node | undefined) => (!n ? 0 : n.kind === "job" ? (dyn.current.get(n.id) ?? (overs.current.get(n.job.id) ? CARD_W * captureRatio(overs.current.get(n.job.id)!) : CARD_W * (1080 / 1280)) + META_H) : n.kind === "failure" ? CARD_W * 0.75 + META_H : CARD_W * captureRatio(n) + META_H)

  const buildLayout = () => {
    const ids = order.current.filter((id) => !inResults.has(id))
    const groups: GroupInput[] = [{ key: "all", label: "", ids, wide: true, total: ids.length, siteOf }]
    if (resultIds.length) groups.unshift({ key: "results", label: split ? active!.name : results ? (results.label ?? queryLabel(results.q, results.filter)) : opened!.name, ids: resultIds })
    if (opened && !opened.auto && !results && !gathered.length) groups.unshift({ key: "results", label: opened.name, ids: ["empty:" + opened.id], total: 0 })
    if (matchIds.length) groups.unshift({ key: "matches", label: `Not in the set${results!.q ? `, matching “${results!.q}”` : results!.filter.type || results!.filter.status ? `: ${queryLabel("", results!.filter)}` : ""}. Click to add`, ids: matchIds })
    return computeLayout(groups, (id) => (isExtraId(id) ? 160 : heightOf(byId.get(id))), sticky.current)
  }
  const layout = buildLayout()
  layoutRef.current = layout
  const fitKey = "all"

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
    ;(window as unknown as { __surface?: Surface }).__surface = s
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
      if (id.startsWith("label:") || id.startsWith("job:") || isExtraId(id) || viewportRef.current!.dataset.adding) return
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
      fitted.current = ""
    }
  }, [])

  useLayoutEffect(() => {
    const s = engine.current
    if (!s) return
    s.sync(els.current)
    s.setTargets(layout.rects)
    if (flyToResults.current) {
      // search answered: the camera goes to the results group
      flyToResults.current = false
      const r = layout.groups.get("results")
      const m = layout.groups.get("matches")
      if (r && m) s.flyTo({ x: Math.min(r.x, m.x), y: r.y, w: Math.max(r.x + r.w, m.x + m.w) - Math.min(r.x, m.x), h: m.y + m.h - r.y })
      else if (r ?? m) s.flyTo((r ?? m)!)
    } else if (fitted.current !== fitKey && nodes.length) {
      // frame everything once the library has something in it, and again when the arrangement changes
      if (fitted.current) s.flyTo(layout.bounds)
      else s.jumpTo(layout.bounds)
      fitted.current = fitKey
    }
  })

  // opening a set takes the camera to its captures; closing brings it back
  const flown = useRef<string | null>(null)
  const beforeSet = useRef<ReturnType<Surface["snapshot"]> | null>(null)
  useEffect(() => {
    const s = engine.current
    const want = openSet
    if (!s || want === flown.current) return
    if (want) {
      beforeSet.current ??= s.snapshot()
      const r = layoutRef.current?.groups.get("results")
      if (r) s.flyTo(r)
    } else if (beforeSet.current) {
      s.restore(beforeSet.current)
      beforeSet.current = null
    }
    flown.current = want
  })
  const [naming, setNaming] = useState(false)
  const openTheSet = (id: string | null) => {
    setNaming(false)
    setText("")
    // a page type cannot be added to, so it never becomes the set being filled
    if (id) setTarget(id.startsWith("auto:") ? null : id)
    if (live.current.searchActive) live.current.clearSearch()
    setSelected(null)
    setMarked([])
    setMenu(false)
    setPeek(null)
    setOpenSet(id)
  }
  // a press on the canvas puts the menu away
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (!viewportRef.current!.contains(t) || t.closest("[data-ui]")) return
      setMenu(false)
      setPeek(null)
    }
    window.addEventListener("pointerdown", down, true)
    return () => window.removeEventListener("pointerdown", down, true)
  }, [])

  // Shift+click marks a card, Shift+drag marks everything in a rectangle
  useEffect(() => {
    let from: [number, number] | null = null
    const at = (e: PointerEvent): [number, number] => {
      const r = viewportRef.current!.getBoundingClientRect()
      return [e.clientX - r.left, e.clientY - r.top]
    }
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (!e.shiftKey || e.button !== 0 || !viewportRef.current!.contains(t) || t.closest("[data-ui]")) return
      e.stopPropagation()
      e.preventDefault()
      from = at(e)
    }
    const box = (e: PointerEvent) => {
      const [x, y] = at(e)
      return { x: Math.min(x, from![0]), y: Math.min(y, from![1]), w: Math.abs(x - from![0]), h: Math.abs(y - from![1]) }
    }
    const move = (e: PointerEvent) => from && setLasso(box(e))
    const up = (e: PointerEvent) => {
      if (!from) return
      const s = engine.current!
      const b = box(e)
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

  // The real card takes the job card's place: same column, and from where the job card is when grouped.
  const jobDone = (job: Job) => {
    const from = jobNodeId(job.id)
    const there = overs.current.get(job.id)
    // nothing was kept, or it failed: the card it played over comes back where the job was
    if (there && (job.state === "unchanged" || job.state === "failed")) {
      replaces.current.set(there.id, from)
      if (job.failureId) replaces.current.delete(job.failureId)
    }
    overs.current.delete(job.id)
    const joins = joinOnDone.current.get(job.id)
    if (joins && job.state === "done") store.put(joins, [job.url], true)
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
    dyn.current.delete(from)
    slots.current.delete(job.id)
    onJobDone(job.id)
  }

  // ---------- search ----------

  const clearSearch = () => {
    window.clearTimeout(searchTimer.current)
    searchSeq.current++
    setText("")
    setFilter({})
    setResults(null)
    setExtra([])
    setSearching(false)
    setSlowNote(false)
    if (camBefore.current) engine.current?.restore(camBefore.current)
    camBefore.current = null
  }

  const runSearch = (q: string, f: Filter = filter) => {
    dismissHint()
    window.clearTimeout(searchTimer.current)
    setText(q)
    if (!q.trim() && !hasFilter(f)) return clearSearch()
    setFilter(f)
    camBefore.current ??= engine.current?.snapshot() ?? null
    ;(document.activeElement as HTMLElement | null)?.blur()
    const mine = ++searchSeq.current
    setSearching(true)
    setSlowNote(false)
    setResults(null)
    // words may wait for a language model to load on the first search; a filter on its own does not
    if (q.trim()) searchTimer.current = window.setTimeout(() => mine === searchSeq.current && setSlowNote(true), 2500)
    findHits(q.trim(), f).then(
      async (hits) => {
        // a hit can be an older version of an address: its card comes with the results
        const known = new Set(itemsRef.current.map((it) => it.id))
        const older = await fetchCapturesById(hits.map((h) => h.id).filter((id) => !known.has(id))).catch(() => [])
        if (mine !== searchSeq.current) return
        window.clearTimeout(searchTimer.current)
        flyToResults.current = hits.length > 0
        setExtra(older)
        setResults({ q: q.trim(), hits, filter: f })
        setSearching(false)
        setSlowNote(false)
      },
      () => {
        if (mine !== searchSeq.current) return
        window.clearTimeout(searchTimer.current)
        setSearching(false)
        setSlowNote(false)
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
    const mine = ++searchSeq.current
    fetchSimilar(id).then(
      async (hits) => {
        const known = new Set(itemsRef.current.map((it) => it.id))
        const older = await fetchCapturesById(hits.map((h) => h.id).filter((i) => !known.has(i))).catch(() => [])
        if (mine !== searchSeq.current) return
        if (!hits.length) return void toast(`Nothing saved looks like ${name}`)
        camBefore.current = before
        flyToResults.current = true
        setSearching(false)
        setExtra(older)
        setResults({ q: "", hits, filter: {}, label: `Like ${name}` })
      },
      () => toast("Could not look for similar sites. Is the server running?")
    )
  }

  // ---------- adding ----------

  // Several links at once land side by side around the spot, each taking the place of the card nearest to it.
  /** True when the server took at least one of the links. */
  const addLinks = async (links: string[], at?: { x: number; y: number }, into?: string): Promise<boolean> => {
    const s = engine.current
    if (!s || !links.length || adding.current) return false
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
    dismissHint()
    try {
      const { jobs: made, rejected, capped, error } = await startCaptures(links)
      const taken = links.map((_, i) => i).filter((i) => !rejected.includes(links[i]!))
      made.forEach((job, k) => slots.current.set(job.jobId, wanted[taken[k] ?? 0] ?? { before: null }))
      // a link added while a set is being filled joins it when its capture finishes
      const region = into ?? active?.id
      if (region) made.forEach((job) => joinOnDone.current.set(job.jobId, region))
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
    if (id?.startsWith("job:") || id?.startsWith("empty:")) return
    const url = id ? urlKey(byId.get(id)) : null
    // adding: a click on a found card that is not in the set puts it in
    if (active && url && split && matchIds.includes(id!)) return store.put(active.id, [url], true)
    window.clearTimeout(revealTimer.current)
    const next = id && id === selected ? null : id
    setSelected(next)
    if (next) revealTimer.current = window.setTimeout(() => engine.current?.reveal(next), 260)
  }
  // the order the captures read in, for the arrows and "3 of 47"
  const rest = order.current.filter((id) => !inResults.has(id) && !id.startsWith("job:"))
  const flat = [...resultIds, ...rest]
  const step = (dir: 1 | -1) => {
    const next = flat[flat.indexOf(selected ?? "") + dir]
    if (!next) return
    setSelected(next)
    requestAnimationFrame(() => engine.current?.reveal(next))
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
  live.current = { select, step, clearSearch, addLinks, selected, searchActive: !!results || searching }
  const urlsOf = (ids: string[]) => ids.flatMap((id) => urlKey(byId.get(id)) ?? [])
  const proto = useRef({ pick: () => {}, back: (): boolean => false })
  proto.current = {
    pick: () => {
      const ids = marked.length ? marked : [selected ?? hovered.current ?? ""]
      const urls = urlsOf(ids)
      if (urls.length) pickFor(urls)
      else showTip("sets", "Point at a card, or Shift+click a few, then press S.")
    },
    back: () => {
      if (marked.length) setMarked([])
      else if (live.current.selected) return false
      else if (live.current.searchActive) return false
      else if (menu) setMenu(false)
      else if (openSet) {
        setOpenSet(null)
        setTarget(null)
      } else if (target) setTarget(null)
      else return false
      return true
    },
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
    const openBar = () => document.querySelector<HTMLInputElement>("[data-slot=command-input]")?.focus()
    const onKey = (e: KeyboardEvent) => {
      const s = engine.current
      if (!s || e.defaultPrevented || (e.target as HTMLElement).closest?.("[role=dialog],[role=menu]")) return
      if (e.key === "Escape") {
        if (typing()) (document.activeElement as HTMLElement).blur()
        else if (proto.current.back()) return
        else if (live.current.selected) live.current.select(null)
        else if (live.current.searchActive) live.current.clearSearch()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        return openBar()
      }
      if (typing() || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key.toLowerCase() === "s") {
        e.preventDefault()
        return proto.current.pick()
      }
      if (e.key === "?") {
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
      if (!s || typing()) return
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

  // ---------- render ----------

  // what is drawn over a card goes where the card is now, in the very frame the canvas draws it
  const lastZoom = useRef(0)
  const follow = useRef(() => {})
  follow.current = () => {
    const e = engine.current
    if (!e) return
    const { x, y, z } = e.cam
    // not while zooming: the pointer crosses gaps and neighbours, and the button would blink between them
    if (z === lastZoom.current) {
      const under = e.pointer && !viewportRef.current!.classList.contains("panning") ? e.hit(e.pointer[0], e.pointer[1]) : null
      if (under !== hovered.current) {
        hovered.current = under
        setOver(under)
        placePill()
      }
    }
    lastZoom.current = z
    const px = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio
    viewportRef.current!.querySelectorAll<HTMLElement>("[data-follow]").forEach((el) => {
      const id = el.dataset.follow!
      const t = e.targetOf(id)
      const at = e.positionOf(id) ?? t
      if (!t || !at) return
      if (el.classList.contains("card-add")) {
        // on the screen, edge to edge with the picture, half a pixel past it so no light edge shows
        const left = px(x + at.x * z - 0.5)
        const top = px(y + at.y * z - 0.5)
        el.style.width = `${px(x + (at.x + t.w) * z + 0.5) - left}px`
        el.style.height = `${px(y + (at.y + t.h - META_H) * z + 0.5) - top}px`
        el.style.borderRadius = `${8 * z}px`
        // a card taller than the view keeps its button on screen, above the bar at the bottom
        const height = parseFloat(el.style.height)
        const lift = Math.max(0, Math.min(top + height - (viewportRef.current!.clientHeight - 72), height - 44))
        el.style.setProperty("--lift", `${lift}px`)
        el.style.transform = `translate(${left}px, ${top}px)`
      } else {
        el.style.width = `${t.w}px`
        el.style.height = `${t.h - META_H}px`
        el.style.transform = `translate(${at.x}px, ${at.y}px)`
      }
    })
  }
  useLayoutEffect(() => {
    if (engine.current) engine.current.onFrame = () => follow.current()
  }, [])
  // what has just been rendered is placed before it is seen
  useLayoutEffect(() => follow.current())

  // marks over the cards: what is selected, what the set being filled has, what a pointed-at set holds
  const peeked = !openSet ? [...store.sets, ...store.archived, ...autoSets].find((x) => x.id === peek) : undefined
  const marks = nodes.flatMap((n) => {
    const url = urlKey(n)
    if (!layout.rects.get(n.id)) return []
    const inPeek = !!url && !!peeked?.urls.includes(url)
    const tick = marked.includes(n.id)
    const kept = !!url && !opened && !results && !!active?.urls.includes(url)
    const cls = tick || kept || inPeek ? "ring" : peeked ? "dim" : ""
    return cls ? [{ id: n.id, cls, tick }] : []
  })

  const failureOf = (job: Job): Failure | undefined => items.find((it): it is Failure => it.kind === "failure" && it.id === job.failureId)
  // what the bar can go to by name: one entry per capture
  const jumpItems: JumpItem[] = items.flatMap((it) => (it.kind === "capture" ? [{ id: it.id, title: titleOf(it), sub: hostOf(it.url), address: it.url, thumb: `${imageBase(it.id)}?w=120` }] : []))
  const added = (name: string, undo: () => void, n: number) => toast(`Added ${n} ${n === 1 ? "page" : "pages"} to “${name}”`, { action: { label: "Undo", onClick: undo } })
  const suggestions = (() => {
    if (!active) return []
    const all = items.flatMap((it) => (it.kind === "capture" ? [it] : []))
    const mine = all.filter((c) => active.urls.includes(c.url))
    const rest = all.filter((c) => !active.urls.includes(c.url) && c.status !== "blocked")
    // the kind of page the set is about: said in its name, or what most of it is
    const name = active.name.toLowerCase()
    const named = GROUPS.find((g) => !["other", "blocked", "failed", "capturing"].includes(g.key) && (name.includes(g.key) || name.includes(g.label.toLowerCase())))
    const type = named ?? GROUPS.find((g) => !["other", "blocked"].includes(g.key) && mine.filter((c) => c.pageType === g.key).length * 2 > mine.length)
    const sites = new Set(mine.map((c) => c.site))
    const picks = [
      ...rest.filter((c) => sites.has(c.site)).map((c) => ({ id: c.id, why: `Also on ${c.site}` })),
      ...(type ? rest.filter((c) => c.pageType === type.key).map((c) => ({ id: c.id, why: `${type.label} page` })) : []),
    ]
    // one of each: two captures that read the same are no use as two suggestions
    const titleAt = (id: string) => titleOf(all.find((c) => c.id === id)!)
    const taken = new Set(mine.map(titleOf))
    return picks.filter((p) => !taken.has(titleAt(p.id)) && !!taken.add(titleAt(p.id))).slice(0, 3)
  })()
  /** A set with nothing in it yet is not opened: that would hide every page that could go in it. */
  const startFilling = (id: string) => {
    setOpenSet(null)
    setTarget(id)
  }
  const barSets: BarSets = {
    list: store.sets,
    current: active ?? null,
    suggestions,
    options: active ? filterOptions(items.filter((it) => it.kind === "capture" && !active.urls.includes(it.url))).filter((o) => o.dim === "type") : [],
    results: results ? urlsOf(hitIds) : [],
    toggle: (id, url) => store.put(id, [url], !store.sets.find((x) => x.id === id)!.urls.includes(url)),
    naming,
    named: () => setNaming(false),
    rename: store.rename,
    enter: openTheSet,
    leave: () => { if (results) clearSearch(); setOpenSet(null); setTarget(null) },
    create: (name, urls) => {
      const id = store.create(name, urls)
      if (urls.length) openTheSet(id)
      else startFilling(id)
      // kept from a search: the name is a guess, so it is offered for change at once
      setNaming(urls.length > 0)
      toast(urls.length ? `Saved ${urls.length} ${urls.length === 1 ? "page" : "pages"} as a set` : `New set “${name}”. Point at a card to add it.`, { action: { label: "Undo", onClick: () => { store.remove(id); setOpenSet(null); setTarget(null) } } })
    },
    add: (id, urls) => {
      const set = store.sets.find((x) => x.id === id)!
      const fresh = urls.filter((u) => !set.urls.includes(u))
      if (!fresh.length) return void toast(`Already in “${set.name}”`)
      store.put(id, fresh, true)
      added(set.name, () => store.put(id, fresh, false), fresh.length)
    },
    asking,
    cancelNew: () => setAsking(false),
    // a name the person typed is not offered for change; cards already selected start the set
    submitNew: (name) => {
      setAsking(false)
      const urls = urlsOf(marked)
      const id = store.create(name, urls)
      if (urls.length) openTheSet(id)
      else startFilling(id)
      setMarked([])
    },
    captureInto: (id, links) => void addLinks(links, undefined, id),
  }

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
          {layout.labels.map((l) => (
            <div key={l.id} className={`cv-node cv-label ${l.key === "results" && !results && (opened?.auto || opened?.archived) ? "set-wide" : ""}`} style={{ width: l.key === "results" && !results && (opened?.auto || opened?.archived) ? layout.groups.get(l.key)?.w : "max-content" }} ref={(el) => void (el ? els.current.set(l.id, el) : els.current.delete(l.id))}>
              <div>
                <strong>{l.text}</strong>
                <span>{l.count}</span>
                {l.key === "results" && !results && (opened?.auto || opened?.archived) && (
                  <TitleActions
                    set={opened}
                    store={store}
                    onClose={() => setOpenSet(null)}
                    onSave={() => {
                      const id = store.create(opened.name, opened.urls)
                      openTheSet(id)
                      setNaming(true)
                      toast(`Saved ${opened.urls.length} pages as your own set`, { action: { label: "Undo", onClick: () => { store.remove(id); setOpenSet(null); setTarget(null) } } })
                    }}
                  />
                )}
              </div>
            </div>
          ))}
          {[...nodes, ...extras.filter((c) => inResults.has(c.id))].map((n) => (
            <div key={n.kind === "capture" ? `${n.id}.${n.versions}` : n.id} data-node={n.id} className="cv-node" ref={(el) => void (el ? els.current.set(n.id, el) : els.current.delete(n.id))}>
              {n.kind === "job" ? (
                <GeneratingCard job={n.job} failure={failureOf(n.job)} from={overs.current.get(n.job.id) && { id: overs.current.get(n.job.id)!.id, height: CARD_W * captureRatio(overs.current.get(n.job.id)!) }} onHeight={onHeight.current} onDone={jobDone} />
              ) : n.kind === "failure" ? (
                <FailedCard failure={n} selected={selected === n.id} />
              ) : (
                <CaptureCard capture={n} selected={selected === n.id} first={fresh.current.has(n.id) ? `${imageBase(n.id)}?w=480` : undefined} />
              )}
            </div>
          ))}
          {opened && !opened.auto && !results && !gathered.length && (
            <div key={"empty:" + opened.id} className="cv-node" ref={(el) => void (el ? els.current.set("empty:" + opened.id, el) : els.current.delete("empty:" + opened.id))}>
              <div className="set-empty">Nothing here yet. Search below and press Enter on a page to add it, or paste a link.</div>
            </div>
          )}
          {marks.map((m) => (
            <div key={m.id} className={`set-mark ${m.cls}`} data-follow={m.id}>
              {m.tick && <i>✓</i>}
            </div>
          ))}
        </div>
        <div className="cv-over">
          {!opened?.archived && !marked.length && [...capturesRef.current].map((id) => {
            const r = layout.rects.get(id)
            if (!r) return null
            const url = urlKey(byId.get(id))!
            const has = !!active?.urls.includes(url)
            const hovering = id === over
            const match = split && matchIds.includes(id)
            // resting: what a search found can be added, and what the target already has says so
            const leaving = !hovering && id === left
            const resting: BarState | null = match ? "add" : has && !opened && !results ? "added" : null
            const state: BarState | null = hovering || (leaving && !resting) ? (has ? "added" : "add") : resting
            if (!state) return null
            const put = (on: boolean) => {
              store.put(active!.id, [url], on)
              toast(on ? `Added to “${active!.name}”` : `Removed from “${active!.name}”`, { id: "set-put", action: { label: "Undo", onClick: () => store.put(active!.id, [url], !on) } })
            }
            return (
              <CardBar
                key={"bar:" + id}
                state={state}
                leaving={leaving && !resting}
                set={hovering ? active?.name : undefined}
                id={id}
                onPress={() => (!active ? pickFor([url]) : put(!has))}
                onChoose={active && hovering ? () => pickFor([url]) : undefined}
              />
            )
          })}
        </div>
        {lasso && <div className="set-lasso" style={{ left: lasso.x, top: lasso.y, width: lasso.w, height: lasso.h }} />}
        {marked.length > 0 && <SelectionBar count={marked.length} onSets={() => pickFor(urlsOf(marked))} onClear={() => setMarked([])} />}
        {picking && <Picker onUsed={setTarget} store={store} urls={picking.urls} at={picking.at} covers={(x) => members(x.urls).slice(0, 4).map((id) => `${imageBase(id)}?w=120`)} onClose={() => setPicking(null)} />}

        <OmniBar
          {...(imp ? { queue: (barOpen: boolean, onJump: (id: string) => void) => <ImportStatus imp={imp} expanded={importOpen} barOpen={barOpen} onExpand={setImportOpen} onJump={onJump} onChanged={onChanged} /> } : {})}
          text={text}
          filter={filter}
          status={{ searching, active: !!results || searching, q: searching ? text.trim() : (results?.q ?? ""), count: results ? hitIds.length : resultIds.length, slow: slowNote }}
          jump={jumpItems}
          sets={barSets}
          options={filterOptions(items)}
          grouped={false}
          total={items.length}
          facets={facets}
          onFilter={setFilter}
          onStuck={() => showTip("bar", "Type words like “dark saas” or “docs”, or paste a link to capture it. “Show only” lists what you can filter by.")}
          onText={setText}
          onSearch={runSearch}
          onClear={clearSearch}
          onCapture={(links) => void addLinks(links)}
          onJump={jumpTo}
          onCommand={(key) => {
            const s = engine.current
            if (key === "fit") layoutRef.current && s?.flyTo(layoutRef.current.bounds)
            else if (key === "zoom100") s?.zoomBy(1 / s.cam.z)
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
            aria-pressed={menu}
            className={menu ? "bg-secondary" : "text-muted-foreground"}
            onClick={() => {
              setSelected(null)
              setMenu((m) => !m)
            }}
          >
            <Layers /> Sets
          </Button>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
          {menu && (
            <SetsShelf
              auto={autoSets}
              store={store}
              current={openSet}
              covers={(x) => members(x.urls).slice(0, 4).map((id) => `${imageBase(id)}?w=240`)}
              onPick={openTheSet}
              onPeek={setPeek}
              onNew={() => {
                setMenu(false)
                setPeek(null)
                setOpenSet(null)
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

        {/* one line, until the person has searched or added a link */}
        {hint && !imp && !asking && !opened && !target && loaded && nodes.length > 0 && !results && !searching && (
          <p className="pointer-events-none absolute bottom-[68px] left-1/2 -translate-x-1/2 text-xs whitespace-nowrap text-muted-foreground">
            Paste a link with <Kbd>Ctrl V</Kbd> to capture it, or press <Kbd>/</Kbd> to search. <Kbd>?</Kbd> lists the shortcuts.
          </p>
        )}

        {loaded && !nodes.length && !imp && (
          <div className="absolute top-[44%] left-1/2 max-w-sm -translate-x-1/2 -translate-y-1/2">
            <h2 className="text-xl font-medium tracking-tight">Paste a link anywhere</h2>
            <p className="mt-1.5 text-muted-foreground">Copy a site's address and press Ctrl+V. You watch it being visited and read, right where you put it. Or type an address in the bar below.</p>
          </div>
        )}
      </div>

      {panelItem && (
        <CapturePanel
          item={panelItem}
          extra={panelItem.kind === "capture" ? <PanelSets store={store} url={panelItem.url} onOpen={openTheSet} onPick={() => pickFor([panelItem.url])} /> : null}
          position={flat.includes(panelItem.id) ? `${flat.indexOf(panelItem.id) + 1} of ${flat.length.toLocaleString("en-US")}` : ""}
          onClose={() => select(null)}
          onStep={step}
          onSimilar={showSimilar}
          onRetry={(f) => {
            setSelected(null)
            retryFailure(f.id).then(onChanged, onChanged)
          }}
          siteKey={siteKey}
          onOpenPage={jumpTo}
          onAddPages={(urls) => addLinks(urls)}
          capturing={[...overs.current.entries()].some(([jid, there]) => there.id === panelItem.id && jobs.some((j) => j.id === jid))}
          onRemoved={(id, next) => {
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
            setSelected(null)
            removeFailure(f.id).then(onChanged, onChanged)
          }}
        />
      )}
    </div>
  )
}
