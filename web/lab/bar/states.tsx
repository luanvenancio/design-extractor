// THROWAWAY: the real OmniBar (and ImportStatus), untouched, fed every state through its props.
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"

import { OmniBar, type BarStatus, type JumpItem } from "../../src/canvas/OmniBar"
import { ImportStatus } from "../../src/components/ImportStatus"
import { fetchFacets, hostOf, imageBase, titleOf, type Facets, type Failure, type Job } from "../../src/lib/api"
import { fileRefusal } from "../../src/lib/links"
import { EXAMPLES, filterOptions, type Filter } from "../../src/lib/omni"
import type { Import, ImportState } from "../../src/lib/use-import"
import { Backdrop, mount, useLab, type Lib } from "./shared"

type State = {
  text?: string
  filter?: Filter
  status?: Partial<BarStatus>
  open?: boolean
  empty?: boolean
  recent?: string[]
  imp?: ImportState
  expanded?: boolean
  act?: "drop-image" | "drop-bookmarks"
}

const RECENT = ["dark minimalist saas landing", "blue inter", "pricing page"]
const active = (q: string, count: number) => ({ active: true, q, count })

const GROUPS: [string, Record<string, State>][] = [
  ["Resting", { idle: {}, "empty-library": { empty: true }, "empty-library-open": { empty: true, open: true } }],
  ["Opened", { "open-first-time": { open: true }, "open-recent": { open: true, recent: RECENT } }],
  [
    "Typing",
    {
      words: { open: true, text: "tail" },
      colour: { open: true, text: "blue" },
      font: { open: true, text: "inter" },
      hex: { open: true, text: "#3b82f6" },
      "saved-capture": { open: true, text: "@tail" },
      chips: { open: true, filter: { terms: ["blue", "inter"], type: "docs" } },
      command: { open: true, text: "fit" },
      appearance: { open: true, text: "appearance" },
    },
  ],
  [
    "Links",
    {
      "one-link": { open: true, text: "https://linear.app/pricing" },
      "already-saved": { open: true, text: "tailwindcss.com/blog" },
      "several-links": { open: true, text: "linear.app/pricing stripe.com vercel.com/design" },
      "link-and-words": { open: true, text: "pricing linear.app" },
    },
  ],
  [
    "Suggestions",
    {
      "suggest-colour": { open: true, text: "bl" },
      "suggest-type": { open: true, text: "do" },
      "suggest-font": { open: true, text: "in" },
      "suggest-part-hex": { open: true, text: "#3b" },
      "suggest-in-sentence": { open: true, text: "dark blue" },
    },
  ],
  [
    "Chips",
    {
      "chip-waiting": { filter: { terms: ["blue"] } },
      "chip-waiting-open": { open: true, filter: { terms: ["blue"] } },
      "chips-many": { open: true, filter: { terms: ["blue", "#3b82f6", "Inter", "Suisse Intl"], type: "docs", status: "partial" } },
      "chip-saved-long-name": { filter: { like: [{ id: "lab", name: "Tailwind CSS - Rapidly build modern websites without ever leaving your HTML." }] } },
      "chips-results": { filter: { terms: ["blue", "Inter"] }, status: active("", 3) },
      "chips-no-match": { filter: { terms: ["blue"] }, text: "bakery", status: active("bakery", 0) },
      "chips-searching": { filter: { terms: ["blue"] }, status: { searching: true, active: true, q: "" } },
    },
  ],
  [
    "Search",
    {
      searching: { text: "editorial serif", status: { searching: true, active: true, q: "editorial serif" } },
      "searching-slow": { text: "editorial serif", status: { searching: true, active: true, q: "editorial serif", slow: true } },
      results: { text: "blue", status: active("blue", 21) },
      "results-filtered": { text: "inter", filter: { type: "docs" }, status: active("inter", 4) },
      "filter-only": { filter: { status: "partial" }, status: active("", 12) },
      "no-match": { text: "brutalist bakery", status: active("brutalist bakery", 0) },
      "no-match-in-filter": { text: "serif", filter: { type: "docs" }, status: active("serif", 0) },
    },
  ],
  [
    "Import",
    {
      sending: { imp: "sending" },
      capturing: { imp: "capturing" },
      "capturing-expanded": { imp: "capturing", expanded: true },
      "capturing-bar-open": { imp: "capturing", open: true },
      paused: { imp: "paused" },
      reconnecting: { imp: "offline" },
      "some-failed": { imp: "review", expanded: true },
      finished: { imp: "finished" },
    },
  ],
  ["Files", { "image-refused": { act: "drop-image" }, "bookmarks-refused": { act: "drop-bookmarks" } }],
]
const ALL = Object.assign({}, ...GROUPS.map(([, g]) => g)) as Record<string, State>
const NAMES = Object.keys(ALL)

function fakeImport(state: ImportState, lib: Lib): Import {
  const job = (i: number, s: Job["state"]): Job => ({ id: `lab-${i}`, url: lib.captures[i]!.url, site: lib.captures[i]!.site, state: s })
  const failures: Failure[] = [3, 4].map((i) => ({ kind: "failure", id: `lab-f${i}`, url: lib.captures[i]!.url, site: lib.captures[i]!.site, attemptedAt: Date.now(), errorType: "timeout", reason: "The page did not finish loading" }))
  const going = state === "capturing" || state === "paused" || state === "offline"
  return {
    state,
    total: 24,
    done: state === "finished" ? 24 : state === "sending" ? 0 : state === "review" ? 22 : 9,
    running: going ? [job(0, "running"), job(1, "running")] : [],
    waiting: going ? [job(5, "queued"), job(6, "queued"), job(7, "queued")] : [],
    saved: state === "sending" ? [] : lib.captures.slice(8, 11),
    failures: state === "review" || state === "capturing" ? failures : [],
    minutes: state === "capturing" ? 3 : null,
    pause: () => toast("Pause or dismiss"),
    dismiss: () => toast("Dismissed"),
  }
}

function Stage({ s, lib }: { s: State; lib: Lib }) {
  const [facets, setFacets] = useState<Facets>({ fonts: [], colors: [] })
  useEffect(() => void fetchFacets().then(setFacets, () => {}), [])
  const box = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(s.text ?? "")
  const [filter, setFilter] = useState<Filter>(s.filter ?? {})
  const [expanded, setExpanded] = useState(!!s.expanded)
  // the bar reads recent searches from storage as it mounts, so they are seeded before it does
  useState(() => localStorage.setItem("design-extractor.recent-searches", JSON.stringify(s.recent ?? [])))
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (s.open) box.current?.querySelector("input")?.focus()
      if (s.act) toast(fileRefusal(s.act === "drop-image" ? ["Screenshot 2026-12-23.png"] : ["bookmarks.html"], "Drop"), { id: "lab", duration: Infinity })
    }, 50)
    return () => {
      window.clearTimeout(t)
      toast.dismiss("lab")
    }
  }, [s])
  const items = s.empty ? [] : lib.items
  const jump: JumpItem[] = items.flatMap((i) => (i.kind === "capture" ? [{ id: i.id, title: titleOf(i), sub: hostOf(i.url), address: i.url, thumb: `${imageBase(i.id)}?w=120` }] : []))
  const status: BarStatus = { searching: false, active: false, q: "", count: 0, slow: false, ...s.status }
  const imp = s.imp ? fakeImport(s.imp, lib) : null
  return (
    <div ref={box} className="relative min-w-0 flex-1 overflow-hidden">
      <Backdrop captures={s.empty ? [] : lib.captures.slice(0, 12)} />
      <OmniBar
        {...(imp ? { queue: (barOpen: boolean, onJump: (id: string) => void) => <ImportStatus imp={imp} expanded={expanded} barOpen={barOpen} onExpand={setExpanded} onJump={onJump} onChanged={() => {}} /> } : {})}
        text={text}
        filter={filter}
        status={status}
        jump={jump}
        options={filterOptions(items)}
        grouped={false}
        total={items.length}
        facets={facets}
        onFilter={setFilter}
        onText={setText}
        onSearch={(q, f) => {
          setText(q)
          setFilter(f)
          toast(`Search: ${q || EXAMPLES[0]}`)
        }}
        onClear={() => setText("")}
        onCapture={(links) => toast(`Capture ${links.length}`)}
        onJump={() => toast("Go to capture")}
        onCommand={(k) => toast(`Command: ${k}`)}
      />
    </div>
  )
}

const read = () => {
  const v = new URLSearchParams(location.search).get("__state")
  return v && v in ALL ? v : "idle"
}

function Page() {
  const { lib, error } = useLab()
  const [name, setName] = useState(read)
  const go = (n: string) => {
    const url = new URL(location.href)
    url.searchParams.set("__state", n)
    history.replaceState(null, "", url)
    setName(n)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // [ and ] even while the bar's field is focused, since that is most of the states
      const step = e.key === "]" ? 1 : e.key === "[" ? -1 : 0
      if (!step || e.ctrlKey || e.metaKey) return
      e.preventDefault()
      go(NAMES[(NAMES.indexOf(read()) + step + NAMES.length) % NAMES.length]!)
    }
    window.addEventListener("keydown", key, true)
    return () => window.removeEventListener("keydown", key, true)
  }, [])
  return (
    <div className="flex h-full">
      <nav onMouseDown={(e) => e.preventDefault()} style={{ width: 190, overflow: "auto", padding: 8, background: "#111", color: "#bbb", font: "13px system-ui" }}>
        {GROUPS.map(([heading, states]) => (
          <div key={heading} style={{ marginBottom: 12 }}>
            <div style={{ color: "#777", fontSize: 11, padding: "4px 8px" }}>{heading}</div>
            {Object.keys(states).map((n) => (
              <button key={n} onClick={() => go(n)} style={{ display: "block", width: "100%", textAlign: "left", padding: "4px 8px", borderRadius: 6, background: n === name ? "#333" : "none", color: n === name ? "#fff" : "inherit" }}>
                {n}
              </button>
            ))}
          </div>
        ))}
        <div style={{ color: "#777", fontSize: 11, padding: 8 }}>[ and ] step through</div>
      </nav>
      {lib ? <Stage key={name} s={ALL[name]!} lib={lib} /> : <p className="p-6 text-sm text-muted-foreground">{error || "Reading the library…"}</p>}
    </div>
  )
}

mount(<Page />)
