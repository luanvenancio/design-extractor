// A large import, told by the search bar instead of one card per link. Everything here is
// derived from the job events, GET /api/queue and the library list.
import { useCallback, useEffect, useRef, useState } from "react"

import type { Capture, Failure, Item, Job } from "./api"

/** Up to this many links, each is a card on the canvas, where its visit can be watched. */
export const CARDS_UP_TO = 6

type QueueStatus = { paused: boolean; since: number | null; counts: Record<"queued" | "running" | "done" | "failed" | "unchanged" | "cancelled", number> }
export type ImportState = "sending" | "offline" | "capturing" | "paused" | "review" | "finished"
export type Import = {
  state: ImportState
  total: number
  done: number
  running: Job[]
  waiting: Job[]
  /** newest first */
  saved: Capture[]
  failures: Failure[]
  /** minutes left, once enough pages have finished to tell */
  minutes: number | null
  pause: () => void
  dismiss: () => void
}

const DISMISSED = "design-extractor.import-dismissed"
const dismissedImport = () => {
  try {
    return Number(localStorage.getItem(DISMISSED))
  } catch {
    return 0
  }
}

export function useImport(items: Item[], jobs: Job[], connected: boolean, sending: number): Import | null {
  const [status, setStatus] = useState<QueueStatus | null>(null)
  const [dismissed, setDismissed] = useState(dismissedImport)
  const open = jobs.filter((j) => j.state === "queued" || j.state === "running")
  const changes = jobs.map((j) => j.id + j.state).join()

  const pending = useRef(0)
  // the rate since this page started watching, measured as the counts come in
  const start = useRef<{ at: number; finished: number; since: number | null } | null>(null)
  const [minutes, setMinutes] = useState<number | null>(null)
  const measure = useCallback((s: QueueStatus) => {
    const finished = s.counts.done + s.counts.unchanged + s.counts.failed
    const left = s.counts.queued + s.counts.running
    if (!left || s.paused) start.current = null
    else if (!start.current || start.current.since !== s.since) start.current = { at: Date.now(), finished, since: s.since }
    const gone = start.current ? finished - start.current.finished : 0
    setMinutes(gone >= 5 ? Math.ceil((((Date.now() - start.current!.at) / gone) * left) / 60_000) : null)
  }, [])
  const load = useCallback(() => {
    fetch("/api/queue")
      .then((r) => (r.ok ? (r.json() as Promise<QueueStatus>) : null))
      .then((s) => {
        if (!s) return
        setStatus(s)
        measure(s)
      })
      .catch(() => {})
  }, [measure])
  // throttled, not debounced: a long import never goes quiet
  useEffect(() => {
    if (pending.current) return
    pending.current = window.setTimeout(() => {
      pending.current = 0
      load()
    }, 250)
  }, [changes, connected, load])

  const c = status?.counts
  const since = status?.since ?? null
  const done = c ? c.done + c.unchanged : 0
  const finished = c ? done + c.failed : 0
  const total = Math.max(finished + (c ? c.queued + c.running : 0), finished + open.length)

  // a failure stays listed while it exists, even after a retry starts the queue's counting again
  const [seen, setSeen] = useState(() => new Set<string>())
  const failures = items.filter((it): it is Failure => it.kind === "failure" && (seen.has(it.id) || (since !== null && it.attemptedAt >= since)))

  // which import a dismissal was for; a server that does not say when it began is told apart by its size
  const key = since ?? -finished
  const active = total > CARDS_UP_TO && (open.length > 0 || key !== dismissed)
  if (active && failures.some((f) => !seen.has(f.id))) setSeen(new Set([...seen, ...failures.map((f) => f.id)]))

  const paused = !!status?.paused

  const pause = () => {
    setStatus((s) => s && { ...s, paused: !s.paused })
    fetch("/api/queue", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ paused: !paused }) }).then(load, load)
  }
  const dismiss = () => {
    setSeen(new Set())
    setDismissed(key)
    try {
      localStorage.setItem(DISMISSED, String(key))
    } catch {
      // private window: the summary comes back on reload
    }
  }
  const rest = { pause, dismiss, minutes, failures }

  if (sending > CARDS_UP_TO && !active) return { ...rest, state: "sending", total: sending, done: 0, running: [], waiting: [], saved: [] }
  if (!active) return null
  const running = open.filter((j) => j.state === "running")
  // jobs arrive newest first; the queue takes the oldest first
  const waiting = open.filter((j) => j.state === "queued").reverse()
  const saved = items.filter((it): it is Capture => it.kind === "capture" && since !== null && it.capturedAt >= since).slice(0, 3)
  const state: ImportState = !connected ? "offline" : open.length ? (paused ? "paused" : "capturing") : failures.length ? "review" : "finished"
  return { ...rest, state, total, done, running, waiting, saved }
}
