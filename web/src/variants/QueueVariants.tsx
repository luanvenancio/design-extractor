// Three answers to "what should the bar say while it works through an import?". Candidates only.
import { useEffect, useState, type ReactNode } from "react"
import { Check, ChevronUp, Pause, Play, RotateCw, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import type { Link, Sim } from "./queue-sim"
import "./queue.css"

export type QueueProps = {
  sim: Sim
  actions: { pause: () => void; retry: (l: Link) => void; remove: (l: Link) => void; clear: () => void }
  expanded: boolean
  barOpen: boolean
  onExpand: (open: boolean) => void
}

const left = (s: Sim) => s.waiting.length + s.running.length
const finished = (s: Sim) => left(s) === 0

function thumb(link: Link) {
  const c = document.createElement("canvas")
  c.width = 220
  c.height = 144
  const g = c.getContext("2d")!
  const hue = [...link.host].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 360, 7)
  g.fillStyle = `hsl(${hue} 12% 90%)`
  g.fillRect(0, 0, 220, 144)
  g.fillStyle = `hsl(${hue} 35% 40%)`
  g.fillRect(16, 46, 110, 14)
  g.fillStyle = "#222"
  g.font = "600 18px sans-serif"
  g.fillText(link.host, 16, 32)
  g.fillStyle = "#bbb"
  for (let i = 0; i < 3; i++) g.fillRect(16, 76 + i * 20, 188 - i * 34, 8)
  return c.toDataURL("image/jpeg")
}

const STEPS = ["Opening", "Scrolling", "Reading colours", "Naming fonts", "Saving"]
/** What is being done to a page, advancing while it is on screen. */
function useStep(paused: boolean, offset = 0) {
  const [step, setStep] = useState(offset)
  useEffect(() => {
    if (paused) return
    const t = window.setInterval(() => setStep((n) => Math.min(n + 1, STEPS.length - 1)), 1300)
    return () => clearInterval(t)
  }, [paused])
  return STEPS[step]!
}

/** The frame the three share: a closed row, a drawer above it, and how they open. */
function Shell({ p, row, label, children }: { p: QueueProps; row: ReactNode; label: string; children: ReactNode }) {
  // opened from the keyboard, or folded because the search opened: no motion
  const [byKey, setByKey] = useState(false)
  const toggle = (keyboard: boolean) => {
    setByKey(keyboard)
    if (p.barOpen) (document.activeElement as HTMLElement | null)?.blur()
    p.onExpand(!p.expanded)
  }
  return (
    <div
      className="queue text-xs"
      data-instant={byKey || p.barOpen}
      data-open={p.expanded}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === "Escape" && p.expanded) toggle(true)
      }}
    >
      <div className="queue-drawer" inert={!p.expanded}>
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
      <div className="mb-1 flex items-center gap-1">
        <button type="button" aria-expanded={p.expanded} aria-label={label} onClick={(e) => toggle(e.detail === 0)} className="queue-press group flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-left hover:bg-input/30 focus-visible:outline-2 focus-visible:outline-ring">
          {row}
          <ChevronUp className="queue-chevron size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
        </button>
        {finished(p.sim) ? (
          <Button variant="ghost" size="icon-sm" aria-label="Dismiss the import" title="Dismiss" onClick={p.actions.clear}>
            <X />
          </Button>
        ) : (
          <Button variant="ghost" size="icon-sm" aria-label={p.sim.paused ? "Resume the import" : "Pause the import"} title={p.sim.paused ? "Resume" : "Pause"} onClick={p.actions.pause}>
            {p.sim.paused ? <Play /> : <Pause />}
          </Button>
        )}
      </div>
    </div>
  )
}

function Failures({ p }: { p: QueueProps }) {
  return (
    <ScrollArea className="h-33">
      <ul className="px-1">
        {p.sim.failures.map((f) => (
          <li key={f.link.url} className="queue-in flex h-11 items-center gap-1 px-1" title={f.link.url}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] leading-4">
                {f.link.host}
                <span className="text-muted-foreground">/{f.link.path}</span>
              </span>
              <span className="block truncate leading-4 text-muted-foreground">{f.reason}</span>
            </span>
            <Button variant="ghost" size="icon-xs" aria-label={`Try ${f.link.url} again`} title="Try again" onClick={() => p.actions.retry(f.link)}>
              <RotateCw />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label={`Remove ${f.link.url}`} title="Remove from this import" onClick={() => p.actions.remove(f.link)}>
              <X />
            </Button>
          </li>
        ))}
      </ul>
    </ScrollArea>
  )
}

// ---------- 1. Narrator: the bar says what it is doing, in words ----------

function NarratorLine({ link, paused, offset }: { link: Link; paused: boolean; offset: number }) {
  const step = useStep(paused, offset)
  return (
    <li className="queue-in flex h-9 items-center gap-2 px-2" title={link.url}>
      <span key={step} className={"queue-word w-24 shrink-0 text-muted-foreground" + (paused ? "" : " shimmer")}>
        {paused ? "Held" : step}
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px]">
        {link.host}
        <span className="text-muted-foreground">/{link.path}</span>
      </span>
    </li>
  )
}

export function Narrator(p: QueueProps) {
  const { sim } = p
  const lead = sim.running[0]
  const step = useStep(sim.paused)
  const [review, setReview] = useState(false)
  const last = sim.saved[0]
  const done = finished(sim)
  const sentence = done ? `Saved ${sim.done}${sim.failed ? `, ${sim.failed} to review` : ""}` : sim.paused ? `Paused with ${left(sim)} to go` : `${step} ${lead?.host}`
  return (
    <Shell
      p={p}
      label={`${sentence}. ${sim.done} of ${sim.total} saved. Show details`}
      row={
        <>
          <span className="min-w-0 flex-1">
            <span key={sentence} className={"queue-word block truncate text-[13px]" + (done || sim.paused ? "" : " shimmer text-muted-foreground")}>
              {sentence}
            </span>
          </span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{done ? "" : `${left(sim)} left`}</span>
        </>
      }
    >
      {(review || done) && sim.failed > 0 ? (
        <Failures p={p} />
      ) : (
        <ul className="h-27">
          {sim.running.map((l, i) => (
            <NarratorLine key={l.url} link={l} paused={sim.paused} offset={i} />
          ))}
        </ul>
      )}
      <div className="flex h-8 items-center gap-2 px-2 text-muted-foreground">
        <span key={last?.url} className="queue-word min-w-0 flex-1 truncate">
          {last ? (
            <>
              <Check className="mr-1 inline size-3" />
              {last.host} is on the canvas
            </>
          ) : (
            "Finished pages appear on the canvas"
          )}
        </span>
        {sim.failed > 0 && !done && (
          <Button variant="ghost" size="xs" aria-pressed={review} onClick={() => setReview(!review)}>
            {sim.failed} to review
          </Button>
        )}
      </div>
    </Shell>
  )
}

// ---------- 2. Filmstrip: the pages themselves, the same pictures closed and open ----------

export function Filmstrip(p: QueueProps) {
  const { sim } = p
  const [review, setReview] = useState(false)
  const done = finished(sim)
  const shown = (done ? sim.saved : sim.running).slice(0, 3)
  return (
    <Shell
      p={p}
      label={`Import: ${sim.done} of ${sim.total} saved, ${sim.failed} failed. Show the pages`}
      row={
        <>
          {/* the pictures live in the drawer when open; here they are a small stack */}
          <span aria-hidden className="queue-stack relative h-6 w-15 shrink-0">
            {shown.map((l, i) => (
              <img key={l.url} src={thumb(l)} alt="" className="queue-in absolute top-0 h-6 w-9 rounded-[5px] object-cover ring-2 ring-card" style={{ left: i * 12, zIndex: 3 - i }} />
            ))}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px]">
            {done ? "Import finished" : sim.paused ? "Paused" : "Capturing"}
            <span className="text-muted-foreground tabular-nums">
              {" "}
              {sim.done}/{sim.total}
            </span>
          </span>
          {sim.failed > 0 && <span className="shrink-0 rounded-full bg-destructive/15 px-1.5 text-destructive tabular-nums">{sim.failed} failed</span>}
        </>
      }
    >
      {review && sim.failed > 0 ? (
        <Failures p={p} />
      ) : (
        <div className="px-1 pt-1">
          <ul className="grid h-24 grid-cols-3 gap-1.5">
            {shown.map((l, i) => (
              <li key={l.url} title={l.url} className="queue-grow min-w-0" style={{ "--i": i } as React.CSSProperties}>
                <span className="relative block overflow-hidden rounded-lg">
                  <img src={thumb(l)} alt="" className="h-18 w-full object-cover object-top" />
                  {!done && !sim.paused && <span aria-hidden className="queue-scan" />}
                </span>
                <span className="mt-1 block truncate">{l.host}</span>
              </li>
            ))}
          </ul>
          <div className="mt-1 flex h-8 items-center gap-1.5 text-muted-foreground">
            <span className="shrink-0">{sim.saved.length ? "Just saved" : "Nothing saved yet"}</span>
            {sim.saved.map((l) => (
              <img key={l.url} src={thumb(l)} alt={l.host} title={l.host} className="queue-land h-5 w-8 rounded-[4px] object-cover" />
            ))}
          </div>
        </div>
      )}
      {sim.failed > 0 && (
        <div className="flex justify-end px-1 pb-1">
          <Button variant="ghost" size="xs" aria-pressed={review} onClick={() => setReview(!review)}>
            {review ? "Back to pages" : `Review ${sim.failed} failed`}
          </Button>
        </div>
      )}
    </Shell>
  )
}

// ---------- 3. Forecast: how long, and whether it needs you ----------

const eta = (s: Sim) => {
  const minutes = Math.ceil((left(s) * 2.5) / 60)
  return minutes <= 1 ? "under a minute" : `about ${minutes} min`
}

export function Forecast(p: QueueProps) {
  const { sim } = p
  const [tab, setTab] = useState<"sites" | "failed">("sites")
  const done = finished(sim)
  const sites = new Map<string, number>()
  for (const l of [...sim.running, ...sim.waiting]) sites.set(l.host, (sites.get(l.host) ?? 0) + 1)
  const top = [...sites].sort((a, b) => b[1] - a[1])
  const head = done ? "Import finished" : sim.paused ? "Paused" : `${eta(sim)[0]!.toUpperCase()}${eta(sim).slice(1)} left`
  const share = (n: number) => `max(4px, ${(n / sim.total) * 100}%)`
  return (
    <Shell
      p={p}
      label={`${head}. ${sim.done} of ${sim.total} saved, ${sim.failed} failed. Show details`}
      row={
        <span className="min-w-0 flex-1">
          <span className="flex justify-between gap-2">
            <span key={head} className="queue-word truncate text-[13px]">
              {head}
            </span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {sim.done}/{sim.total}
            </span>
          </span>
          <span className="queue-meter mt-1.5">
            {sim.done > 0 && <span className="queue-fill" data-running={!done && !sim.paused} style={{ width: share(sim.done) }} />}
            {sim.failed > 0 && <span className="queue-fill queue-failed" style={{ width: share(sim.failed) }} />}
          </span>
        </span>
      }
    >
      <div className="flex gap-1 px-1 pt-1 pb-1.5">
        <Button variant="ghost" size="xs" aria-pressed={tab === "sites"} className="aria-pressed:bg-secondary" onClick={() => setTab("sites")}>
          Coming up
        </Button>
        <Button variant="ghost" size="xs" aria-pressed={tab === "failed"} className="aria-pressed:bg-secondary" disabled={!sim.failed} onClick={() => setTab("failed")}>
          Failed {sim.failed}
        </Button>
      </div>
      {tab === "failed" && sim.failed > 0 ? (
        <Failures p={p} />
      ) : (
        <ul className="h-33 px-2">
          {top.slice(0, 5).map(([host, n]) => (
            <li key={host} className="flex h-6.5 items-center gap-2">
              <span className="w-32 shrink-0 truncate">{host}</span>
              <span aria-hidden className="h-1 flex-1">
                <span className="block h-full rounded-full bg-muted-foreground/50 transition-[width] duration-500" style={{ width: `${(n / top[0]![1]) * 100}%` }} />
              </span>
              <span className="w-6 text-right text-muted-foreground tabular-nums">{n}</span>
            </li>
          ))}
          {done && <li className="text-muted-foreground">Nothing left in the queue.</li>}
        </ul>
      )}
    </Shell>
  )
}
