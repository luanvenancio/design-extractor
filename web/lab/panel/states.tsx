// THROWAWAY: the real CapturePanel, untouched, and three proposed layouts, in every state the
// code reaches. Real captures from data-panel/ (a copy of data/, re-captured). The states are
// made at the data boundary: fetch is wrapped, and nothing is written back to the library.
import { StrictMode, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"

import "../../src/index.css"
import "../../src/canvas/canvas.css"
import "../../src/canvas/generating.css"
import { CapturePanel, type PanelProps } from "../../src/components/CapturePanel"
import { Toaster } from "../../src/components/ui/sonner"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import type { Capture, CaptureDetail, Failure, Item } from "../../src/lib/api"
import { Panel, type Section } from "./panel"
import sections from "./sections.json"

const real = window.fetch.bind(window)
const get = async <T,>(url: string) => (await real(url).then((r) => r.json())) as T

type Lib = { captures: Capture[]; failures: Failure[]; all: Capture[]; details: Map<string, CaptureDetail> }
type Net = { match: RegExp; method?: string; as: "never" | "fail" }
type State = { item: (l: Lib) => Item | undefined; net?: Net[]; capturing?: boolean; section?: number; space?: boolean; click?: string[] }

const newest = (l: Lib, part: string) => l.captures.find((c) => c.url.includes(part))
const oldest = (l: Lib, part: string) => l.all.filter((c) => c.url.includes(part)).at(-1)
const where = (test: (d: CaptureDetail) => boolean) => (l: Lib) => l.captures.find((c) => test(l.details.get(c.id)!))
const reason = (code: string) => where((d) => d.status !== "blocked" && d.reasons.some((r) => r.code === code))
const linear = (l: Lib) => l.captures.find((c) => c.url === "https://linear.app")
const DETAIL = /\/api\/captures\/[^/?]+$/

const GROUPS: [string, Record<string, State>][] = [
  ["Reading", {
    complete: { item: linear },
    "old-reading": { item: (l) => l.all.filter((c) => c.url === "https://linear.app").at(-1) },
    "with-note": { item: (l) => newest(l, "expanse") },
    "one-screen": { item: (l) => newest(l, "does-not-exist") },
    "very-long-page": { item: (l) => newest(l, "tailwindcss.com/blog") },
  }],
  ["Gaps", {
    "kept-loading": { item: reason("network_never_idle") },
    "screenshot-cut": { item: reason("screenshot_truncated") },
    "no-headings": { item: (l) => l.all.find((c) => c.status !== "blocked" && !l.details.get(c.id)!.signals?.headingFont.family) },
    blocked: { item: where((d) => d.status === "blocked") },
  }],
  ["Loading", {
    loading: { item: linear, net: [{ match: DETAIL, as: "never" }] },
    "read-failed": { item: linear, net: [{ match: DETAIL, as: "fail" }] },
    "capture-again-running": { item: linear, capturing: true },
  }],
  ["Versions", {
    "versions-look-same": { item: linear },
    "versions-differ": { item: (l) => newest(l, "notion.com"), click: ["Versions"] },
    compare: { item: (l) => newest(l, "notion.com"), click: ["Versions", "Compare"] },
    "delete-version": { item: linear, click: ["More", "Delete"] },
    "delete-only-capture": { item: (l) => newest(l, "linear.app/pricing"), click: ["More", "Delete"] },
  }],
  ["Site pages", {
    "saved-and-found": { item: linear, click: ["More", "Pages of this site"] },
    "none-found": { item: (l) => newest(l, "zeron"), click: ["More", "Pages of this site"] },
    "menu-never-read": { item: (l) => oldest(l, "inboxjot"), click: ["More", "Pages of this site"] },
    "reading-menu": { item: (l) => oldest(l, "inboxjot"), net: [{ match: /\/pages$/, method: "POST", as: "never" }], click: ["More", "Pages of this site", "Find pages"] },
    "menu-failed": { item: (l) => oldest(l, "inboxjot"), net: [{ match: /\/pages$/, method: "POST", as: "fail" }], click: ["More", "Pages of this site", "Find pages"] },
  }],
  ["Opened up", {
    "opened-at-section": { item: linear, section: 4 },
    "full-page-at-section": { item: linear, section: 4, space: true },
    "full-page": { item: linear, space: true },
    "send-to-ai": { item: linear, click: ["Send to AI"] },
    "send-to-ai-failed": { item: linear, net: [{ match: /\/brief/, as: "fail" }], click: ["Send to AI"] },
    "send-to-ai-blocked": { item: where((d) => d.status === "blocked"), click: ["Send to AI"] },
  }],
  ["Failed capture", { failed: { item: (l) => l.failures[0] } }],
]

const OPTIONS = [
  ["today", "Today (real panel)"],
  ["picture", "1 · On the screenshot"],
  ["bare", "2 · No card"],
  ["ticket", "3 · Outlined card"],
] as const

const STATES = GROUPS.flatMap(([, s]) => Object.entries(s))
const params = new URLSearchParams(location.search)
const stateId = STATES.find(([id]) => id === params.get("__state"))?.[0] ?? "complete"
const state = STATES.find(([id]) => id === stateId)![1]
const option = (OPTIONS.find(([id]) => id === params.get("__option"))?.[0] ?? "picture") as "today" | "picture" | "bare" | "ticket"

window.fetch = (input, init) => {
  const url = String(input instanceof Request ? input.url : input)
  const method = init?.method ?? "GET"
  const rule = state.net?.find((r) => r.match.test(url) && (r.method ?? "GET") === method)
  if (rule?.as === "never") return new Promise<Response>(() => {})
  if (rule?.as === "fail") return Promise.resolve(Response.json({ error: "Could not read the site's menu" }, { status: 500 }))
  // the lab never writes: the library copy stays as it was
  if (method !== "GET") return Promise.resolve(Response.json({ jobs: [] }, { status: 202 }))
  return real(input, init)
}

const go = (next: { __state?: string; __option?: string }) => {
  const u = new URL(location.href)
  Object.entries({ __state: stateId, __option: option, ...next }).forEach(([k, v]) => u.searchParams.set(k, v))
  location.assign(u)
}

/** Presses the buttons a state needs, as each appears. A step today's panel does not have (it shows History at once) is skipped. */
async function press(labels: string[]) {
  for (const label of labels) {
    const absentToday = option === "today" && ["More", "Pages of this site", "Versions"].includes(label)
    for (let i = 0; i < (absentToday ? 0 : 30); i++) {
      const el = [...document.querySelectorAll<HTMLElement>("aside button, aside summary, [data-slot=popover-content] button, [role=dialog] button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim().startsWith(label))
      if (el) {
        el.click()
        el.scrollIntoView({ block: "nearest" })
        break
      }
      await new Promise((r) => setTimeout(r, 100))
    }
    await new Promise((r) => setTimeout(r, 200))
  }
}

function Switcher() {
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      if ((e.target as HTMLElement).closest?.("input,textarea,select,[contenteditable],[role=dialog]")) return
      if (e.key.toLowerCase() === "h") return setHidden((h) => !h)
      const n = Number(e.key)
      if (n >= 1 && n <= OPTIONS.length) return go({ __option: OPTIONS[n - 1]![0] })
      const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0
      if (!step) return
      e.preventDefault()
      e.stopPropagation()
      const at = STATES.findIndex(([id]) => id === stateId)
      go({ __state: STATES[(at + step + STATES.length) % STATES.length]![0] })
    }
    window.addEventListener("keydown", key, true)
    document.querySelector(".state-switcher [data-state][aria-pressed=true]")?.scrollIntoView({ block: "center" })
    return () => window.removeEventListener("keydown", key, true)
  }, [])
  if (hidden) return null
  return (
    <nav className="state-switcher" aria-label="States">
      <div className="state-switcher-group" role="group" aria-label="Option">
        <span className="state-switcher-heading">▸ Option (keys 1–4)</span>
        {OPTIONS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={option === id} onClick={() => go({ __option: id })}>
            {label}
          </button>
        ))}
      </div>
      {GROUPS.map(([name, states]) => (
        <div key={name} className="state-switcher-group" role="group" aria-label={name}>
          <span className="state-switcher-heading">▸ {name}</span>
          {Object.keys(states).map((id) => (
            <button key={id} type="button" data-state={id} aria-pressed={stateId === id} onClick={() => go({ __state: id })}>
              {id}
            </button>
          ))}
        </div>
      ))}
    </nav>
  )
}

function Page() {
  const [lib, setLib] = useState<Lib | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    void (async () => {
      const items = (await get<{ data: Item[] }>("/api/captures")).data
      const captures = items.filter((i): i is Capture => i.kind === "capture")
      const all = (await get<{ data: Item[] }>("/api/captures?all=1")).data.filter((i): i is Capture => i.kind === "capture")
      const details = new Map(await Promise.all(all.map(async (c) => [c.id, await get<CaptureDetail>(`/api/captures/${c.id}`)] as const)))
      setLib({ captures, all, details, failures: items.filter((i): i is Failure => i.kind === "failure") })
    })().catch((e: Error) => setError(e.message))
  }, [])
  const item = lib ? state.item(lib) : undefined
  useEffect(() => {
    if (!item) return
    const t = setTimeout(() => {
      if (state.space) document.dispatchEvent(new KeyboardEvent("keydown", { key: " " }))
      if (state.click) void press(state.click)
    }, 600)
    return () => clearTimeout(t)
  }, [item?.id])
  const nothing = () => {}
  const props: PanelProps | null = item
    ? { item, position: "3 of 17", onClose: nothing, onStep: nothing, onSimilar: nothing, onRetry: nothing, onRemove: nothing, onRemoved: nothing, onOpenPage: nothing, onAddPages: async () => true, capturing: !!state.capturing, section: state.section === undefined ? undefined : { ...(sections as unknown as Record<string, Section[]>)[item.id]![state.section]!, captureId: item.id, index: state.section, image: `/api/captures/${item.id}/sections/${state.section}`, answers: true } }
    : null
  return (
    <div className="flex h-full justify-end">
      <Switcher />
      <div className="grid flex-1 place-items-center p-6 text-sm text-muted-foreground">
        {error ? `The library could not be read: ${error}` : !lib ? "Reading the library…" : !item ? `No capture in data-panel/ gives the state “${stateId}”.` : ""}
      </div>
      {props && (option === "today" || item!.kind === "failure" ? <CapturePanel {...props} /> : <Panel data={option} {...props} sections={sections as unknown as Record<string, Section[]>} />)}
    </div>
  )
}

const style = document.createElement("style")
style.textContent = `
.state-switcher{all:unset;position:fixed;z-index:100;pointer-events:auto;left:12px;top:12px;bottom:12px;width:184px;display:flex;flex-direction:column;gap:14px;overflow-y:auto;scrollbar-width:none;padding:6px;border-radius:14px;background:rgb(20 20 20/.92);box-shadow:inset 0 0 0 1px rgb(255 255 255/.1);font:13px/1 system-ui,sans-serif;user-select:none}
.state-switcher-group{display:flex;flex-direction:column;gap:2px}
.state-switcher-heading{padding:4px 10px 6px;font-size:11px;font-weight:500;color:rgb(255 255 255/.45)}
.state-switcher button{all:unset;flex:none;padding:7px 10px;border-radius:8px;color:rgb(255 255 255/.6);cursor:pointer;white-space:nowrap}
.state-switcher button:hover{color:rgb(255 255 255/.85)}
.state-switcher button[aria-pressed=true]{background:rgb(255 255 255/.14);color:#fff;font-weight:500}
.state-switcher button:focus-visible{outline:2px solid rgb(255 255 255/.7)}
`
document.head.append(style)
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider delayDuration={300}>
      <Page />
      <Toaster position="top-center" />
    </TooltipProvider>
  </StrictMode>
)
