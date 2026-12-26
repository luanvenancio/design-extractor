// The search models arriving, told by the search bar: words can be searched meanwhile.
import { useEffect, useState } from "react"
import { Check, CircleAlert } from "lucide-react"

import { watchModels, type ModelsStatus, type SetupStatus } from "@/lib/api"

/** `arrived` is said for a moment; after that the bar is itself again. */
export type Models = ModelsStatus | SetupStatus | { at: "arrived" }

/** Between the download and the reading the models are ready for an instant: that is not the end. */
const SETTLE_MS = 900
const ARRIVED_MS = 2600

export function useModels(): Models {
  const [m, set] = useState<Models>({ at: "ready" })
  useEffect(() => {
    let timer = 0
    let under = false
    const stop = watchModels((next) => {
      window.clearTimeout(timer)
      if (next.at !== "ready") {
        under = true
        return set(next)
      }
      if (!under) return set(next)
      timer = window.setTimeout(() => {
        under = false
        set({ at: "arrived" })
        timer = window.setTimeout(() => set({ at: "ready" }), ARRIVED_MS)
      }, SETTLE_MS)
    })
    return () => {
      window.clearTimeout(timer)
      stop()
    }
  }, [])
  return m
}

const share = (m: Models) => ("total" in m ? (m.done / Math.max(1, m.total)) * 100 : 100)

/** Resting bar: a ring the size of an icon. What it means is said when the bar opens. */
export function ModelRing({ m }: { m: Models }) {
  if (m.at === "ready") return null
  return (
    <span role="img" aria-label={line(m)} title={line(m)} className="omni-swap grid h-9 w-4 shrink-0 place-items-center text-muted-foreground">
      {m.at === "arrived" ? (
        <Check className="size-3.5 text-foreground" />
      ) : stopped(m) ? (
        <CircleAlert className="size-3.5" />
      ) : (
        <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 -rotate-90">
          <circle cx="8" cy="8" r="6.5" fill="none" strokeWidth="2" className="stroke-white/15" />
          <circle cx="8" cy="8" r="6.5" fill="none" strokeWidth="2" strokeLinecap="round" pathLength="100" strokeDasharray={`${share(m)} 100`} className="stroke-foreground transition-[stroke-dasharray] duration-500" />
        </svg>
      )}
    </span>
  )
}

const stopped = (m: Models) => m.at === "stopped" || m.at === "setup-stopped"

const line = (m: Models) =>
  m.at === "setup" ? "Setting up" : m.at === "setup-stopped" ? "Setting up stopped" : m.at === "getting" ? "Getting visual search ready" : m.at === "reading" ? "Looking at your captures" : m.at === "arrived" ? "Visual search is ready" : "Visual search is not ready"

/** Open bar: what is happening, how far it is, and what works meanwhile. */
export function ModelRow({ m, onRetry }: { m: Models; onRetry: () => void }) {
  if (m.at === "ready") return null
  const count = m.at === "getting" || (m.at === "setup" && m.total) ? `${Math.round(m.done / 1e6)} of ${Math.round(m.total / 1e6)} MB` : m.at === "reading" ? `${m.done} of ${m.total}` : ""
  const note = m.at === "setup" ? "Once, in the background. Links you add now are captured as soon as it is done." : m.at === "setup-stopped" ? "Check the connection. It tries again by itself, from where it was." : m.at === "arrived" ? "Search by how a page looks, such as “warm editorial” or “dense dashboard”." : m.at === "stopped" ? "The download stopped. It carries on from where it was." : "Searching by words works now. Searching by look joins in when this is done."
  return (
    <div role="status" className="mb-1 border-b border-white/8 px-2 pt-1.5 pb-2.5 text-[13px]">
      <div className="flex items-baseline justify-between gap-3">
        <span className={m.at === "getting" || m.at === "reading" || m.at === "setup" ? "g-cap working !text-[13px]" : ""}>{line(m)}</span>
        {stopped(m) ? (
          <button type="button" className="omni-press rounded-md px-1.5 text-xs text-foreground hover:bg-white/10" onClick={onRetry}>
            Try again
          </button>
        ) : (
          <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
        )}
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>
    </div>
  )
}
