// Hosts the queue variants on the real canvas with the real library (read only) and a
// simulated import. Delete web/src/variants and the hooks into it once one is chosen.
import { useEffect, useState } from "react"

import { CanvasView } from "@/canvas/CanvasView"
import { useLibrary } from "@/lib/api"
import { Filmstrip, Forecast, Narrator, type QueueProps } from "./QueueVariants"
import { useSim } from "./queue-sim"
import "./picker.css"

const VARIANTS = [
  { id: "narrator", name: "Narrator (shimmer)", Queue: Narrator },
  { id: "filmstrip", name: "Filmstrip", Queue: Filmstrip },
  { id: "forecast", name: "Forecast", Queue: Forecast },
]
const GROUPS = ["What the bar says"]

// Looking must never change the library: every write is refused while the harness is open.
const realFetch = window.fetch.bind(window)
window.fetch = (input, init) => ((init?.method ?? "GET") === "GET" ? realFetch(input, init) : Promise.reject(new Error("Variant preview: nothing is saved or removed")))

// what the person sends through the bar goes to the simulation instead of the server
let sendToSim: (urls: string[]) => void = () => {}
const refuse = window.fetch
window.fetch = (input, init) => {
  if (init?.method !== "POST" || input !== "/api/captures") return refuse(input, init)
  sendToSim((JSON.parse(init.body as string) as { urls: string[] }).urls)
  return Promise.resolve(Response.json({ jobs: [], rejected: [], capped: [] }))
}

function Stage({ variant, items, loaded, error }: { variant: (typeof VARIANTS)[number] } & Pick<ReturnType<typeof useLibrary>, "items" | "loaded" | "error">) {
  const { sim, send, sendMany, sendFew, pause, retry, remove, clear } = useSim()
  useEffect(() => void (sendToSim = send), [send])
  const [expanded, setExpanded] = useState(false)
  const { Queue } = variant
  const actions: QueueProps["actions"] = { pause, retry, remove, clear }
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <CanvasView
        items={items}
        jobs={[]}
        loaded={loaded}
        error={error}
        onJobDone={() => {}}
        onChanged={() => {}}
        queue={sim.total ? (barOpen) => <Queue sim={sim} actions={actions} expanded={expanded && !barOpen} barOpen={barOpen} onExpand={setExpanded} /> : undefined}
      />
      <div className="variant-send">
        <button type="button" onClick={sendMany}>
          Send 500 bookmarks
        </button>
        <button type="button" onClick={sendFew}>
          Send 6 links
        </button>
      </div>
    </div>
  )
}

export default function QueueHarness() {
  const library = useLibrary()
  const read = () => VARIANTS.find((v) => v.id === new URLSearchParams(location.search).get("__variant")) ?? VARIANTS[0]!
  const [variant, setVariant] = useState(read)
  const [hidden, setHidden] = useState(false)
  const pick = (id: string) => {
    const url = new URL(location.href)
    url.searchParams.set("__variant", id)
    history.replaceState(null, "", url)
    setVariant(read())
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented) return
      if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable], [role=dialog]")) return
      if (e.key === "h") return setHidden((h) => !h)
      // with a capture open, the arrows belong to the canvas
      const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0
      if (!step || document.querySelector(".card[data-selected=true]")) return
      e.preventDefault()
      pick(VARIANTS[(VARIANTS.indexOf(read()) + step + VARIANTS.length) % VARIANTS.length]!.id)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  useEffect(() => void document.querySelector(".variant-picker [aria-pressed=true]")?.scrollIntoView({ block: "nearest" }), [variant])

  return (
    <div className="variant-page">
      <div className="variant-layout">
        {!hidden && (
          <>
            <nav className="variant-picker" aria-label="Variants">
              {GROUPS.map((group, g) => (
                <div key={group} className="variant-picker-group" role="group" aria-labelledby={`variants-${g}`}>
                  <span className="variant-picker-heading" id={`variants-${g}`}>
                    <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 3v4a3 3 0 0 0 3 3h7" />
                      <path d="m10 7 3 3-3 3" />
                    </svg>
                    {group}
                  </span>
                  {VARIANTS.map((v) => (
                    <button key={v.id} type="button" aria-pressed={v === variant} onClick={() => pick(v.id)}>
                      {v.name}
                    </button>
                  ))}
                </div>
              ))}
            </nav>
            <div className="variant-picker-select">
              <select aria-label="Variant" value={variant.id} onChange={(e) => pick(e.target.value)}>
                {GROUPS.map((group) => (
                  <optgroup key={group} label={group}>
                    {VARIANTS.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </>
        )}
        <div className="variant-stage">
          {/* drawn once the library is in, so the queue keeps its place at the front */}
          {library.loaded && <Stage key={variant.id} variant={variant} items={library.items} loaded={library.loaded} error={library.error} />}
        </div>
      </div>
    </div>
  )
}
