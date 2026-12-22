// The import, as part of the search bar's panel and in its voice: a heading like "Recent",
// the page in hand under it, and the lists when opened.
import { useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowUpRight, Check, ChevronUp, CircleAlert, RotateCw, Upload, WifiOff, X } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { hostOf, imageBase, removeFailure, retryFailure, titleOf, watchJob, type Failure, type Job } from "@/lib/api"
import type { Import } from "@/lib/use-import"

type Props = {
  imp: Import
  expanded: boolean
  /** the search list is open: the import steps back to its heading */
  barOpen: boolean
  onExpand: (open: boolean) => void
  onJump: (id: string) => void
  onChanged: () => void
}

/** How long a clean finish stays before it clears itself. One with failures waits for the person. */
const FINISHED_STAYS_MS = 8000

const count = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : one + "s"}`
const address = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")

function words(imp: Import): { title: string; hint: string; sign?: ReactNode; busy?: boolean } {
  const of = `${imp.done.toLocaleString("en-US")} of ${imp.total.toLocaleString("en-US")}`
  const failed = imp.failures.length
  switch (imp.state) {
    case "sending":
      return { title: `Adding ${count(imp.total, "link")}`, hint: "", sign: <Upload />, busy: true }
    case "offline":
      return { title: "Reconnecting", hint: of, sign: <WifiOff />, busy: true }
    case "paused":
      return { title: "Capture paused", hint: of }
    case "capturing":
      return { title: "Capturing", hint: failed ? `${of}, ${failed} failed` : imp.minutes ? `${of}, about ${imp.minutes} min left` : of }
    case "review":
      return { title: `${count(failed, "page")} didn't load`, hint: `${imp.done.toLocaleString("en-US")} saved`, sign: <CircleAlert /> }
    case "finished":
      return { title: `Saved ${count(imp.done, "link")}`, hint: "", sign: <Check /> }
  }
}

const Tip = ({ text, children }: { text: string; children: ReactNode }) => (
  <Tooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent>{text}</TooltipContent>
  </Tooltip>
)

const Heading = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="flex h-8 items-end justify-between gap-2 px-2 pb-1 text-xs text-muted-foreground">
    <span className="font-medium">{children}</span>
    {aside}
  </div>
)

// ---------- keeping what has just left long enough to see it leave ----------

type Entry<T> = { item: T; leaving: boolean; arrived: boolean }

function usePresence<T extends { id: string }>(items: T[]): Entry<T>[] {
  const signature = items.map((i) => i.id).join(" ")
  const [state, setState] = useState(() => ({ signature, list: items.map((item): Entry<T> => ({ item, leaving: false, arrived: false })) }))
  if (state.signature !== signature) {
    const now = new Set(items.map((i) => i.id))
    const had = new Set(state.list.map((e) => e.item.id))
    const list = state.list.map((e) => ({ ...e, leaving: !now.has(e.item.id) }))
    items.forEach((item, i) => {
      if (had.has(item.id)) return
      const gone = list.findIndex((e, k) => k >= i && e.leaving)
      list.splice(gone < 0 ? list.length : gone + 1, 0, { item, leaving: false, arrived: true })
    })
    setState({ signature, list })
  }
  useEffect(() => {
    if (!state.list.some((e) => e.leaving)) return
    const t = window.setTimeout(() => setState((s) => ({ ...s, list: s.list.filter((e) => !e.leaving) })), 850)
    return () => clearTimeout(t)
  }, [state.list])
  return state.list
}

// ---------- rows ----------

const EDGE = "h-5 w-7 shrink-0 rounded-[3px] shadow-[0_0_0_1px_rgba(255,255,255,0.09)]"
const Thumb = ({ src, failed }: { src?: string | undefined; failed?: boolean }) => (src ? <img src={src} alt="" className={EDGE + " object-cover object-top"} /> : <span aria-hidden className={EDGE + (failed ? " hatch" : " bg-muted")} />)

const Name = ({ url }: { url: string }) => {
  const [host, ...path] = address(url).split("/")
  return (
    <span className="min-w-0 flex-1 truncate" title={url}>
      {host}
      {path.length > 0 && <span className="text-muted-foreground">/{path.join("/")}</span>}
    </span>
  )
}

const STEP: Record<string, string> = { loading: "Loading", loaded: "Loading", scrolling: "Scrolling", extracting: "Reading", screenshot: "Screenshot", saving: "Saving", reading: "Reading" }

type Outcome = "Saved" | "Didn't load"

/** A page being visited: its live picture and step, and how it ended before it goes. */
function Current({ job, paused, outcome }: { job: Job; paused: boolean; outcome?: Outcome | undefined }) {
  const [step, setStep] = useState("Loading")
  const [frame, setFrame] = useState<string>()
  useEffect(
    () =>
      watchJob(job.id, (msg) => {
        if (msg.type === "frame") setFrame("data:image/jpeg;base64," + msg.data)
        else setStep(STEP[msg.stage]!)
      }),
    [job.id]
  )
  const word = outcome ?? (paused ? "Waiting" : step)
  return (
    <div className="flex h-8 items-center gap-2 px-2 text-sm">
      <span className="relative flex shrink-0">
        <Thumb src={frame} failed={outcome === "Didn't load"} />
        {outcome && (
          <span aria-hidden className="import-badge absolute -right-1 -bottom-1 grid size-3 place-items-center rounded-full bg-foreground text-background ring-2 ring-popover">
            {outcome === "Saved" ? <Check className="size-2" strokeWidth={4} /> : <X className="size-2" strokeWidth={4} />}
          </span>
        )}
      </span>
      <Name url={job.url} />
      <span key={word} className="import-word shrink-0 text-xs text-muted-foreground">
        {word}
      </span>
    </div>
  )
}

const outcomeOf = (imp: Import, job: Job): Outcome => (imp.failures.some((f) => f.url === job.url) ? "Didn't load" : "Saved")

/** While closed: the next page rises into the place of the one that finished. */
function Ticker({ imp }: { imp: Import }) {
  const list = usePresence(imp.running.slice(0, 1))
  return (
    <div className="relative h-8 overflow-hidden">
      {list.map((e) => (
        <div key={e.item.id} className="import-tick absolute inset-x-0 top-0" data-leaving={e.leaving} data-arrived={e.arrived}>
          <Current job={e.item} paused={false} outcome={e.leaving ? outcomeOf(imp, e.item) : undefined} />
        </div>
      ))}
    </div>
  )
}

function Details({ imp, onJump, onRetry, onRemove, hidden }: { imp: Import; onJump: (id: string) => void; onRetry: (f: Failure) => void; onRemove: (f: Failure) => void; hidden: Set<string> }) {
  const running = usePresence(imp.running)
  const saved = usePresence(imp.saved)
  const failures = imp.failures.filter((f) => !hidden.has(f.id))
  return (
    <ScrollArea className="[&>[data-slot=scroll-area-viewport]]:max-h-80 [&>[data-slot=scroll-area-viewport]>div]:block! [&>[data-slot=scroll-area-viewport]>div]:pr-3">
      {failures.length > 0 && (
        <>
          <Heading
            aside={
              failures.length > 1 && (
                <Button variant="ghost" size="xs" className="-mr-2 -mb-1 text-muted-foreground" onClick={() => failures.forEach(onRetry)}>
                  Retry all {failures.length}
                </Button>
              )
            }
          >
            Didn't load
          </Heading>
          <ul>
            {failures.map((f) => (
              <li key={f.id} className="flex items-center gap-2 rounded-sm px-2 py-1 text-sm hover:bg-muted">
                <Thumb failed />
                <span className="min-w-0 flex-1">
                  <span className="flex">
                    <Name url={f.url} />
                  </span>
                  <span className="block truncate text-xs text-muted-foreground" title={f.reason}>
                    {f.reason}
                  </span>
                </span>
                <span className="flex shrink-0 text-muted-foreground">
                  <Tip text="Try again">
                    <Button variant="ghost" size="icon-sm" aria-label={`Retry ${f.url}`} onClick={() => onRetry(f)}>
                      <RotateCw />
                    </Button>
                  </Tip>
                  <Tip text="Open in a new tab">
                    <Button variant="ghost" size="icon-sm" asChild>
                      <a href={f.url} target="_blank" rel="noreferrer" aria-label={`Open ${f.url} in a new tab`}>
                        <ArrowUpRight />
                      </a>
                    </Button>
                  </Tip>
                  <Tip text="Remove">
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove ${f.url}`} onClick={() => onRemove(f)}>
                      <X />
                    </Button>
                  </Tip>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {running.length > 0 && (
        <>
          <Heading aside={imp.waiting.length > 0 && <span className="tabular-nums">{imp.waiting.length.toLocaleString("en-US")} waiting</span>}>{imp.state === "paused" ? "Finishing" : "Capturing now"}</Heading>
          <ul>
            {running.map((e) => (
              <li key={e.item.id} className="import-row" data-leaving={e.leaving} data-arrived={e.arrived}>
                <div className="min-h-0 overflow-hidden">
                  <Current job={e.item} paused={false} outcome={e.leaving ? outcomeOf(imp, e.item) : undefined} />
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {!running.length && imp.waiting.length > 0 && <Heading>{imp.waiting.length.toLocaleString("en-US")} waiting</Heading>}
      {saved.length > 0 && (
        <>
          <Heading>Just saved</Heading>
          <ul>
            {saved.map((e) => (
              <li key={e.item.id} className="import-row" data-leaving={e.leaving} data-arrived={e.arrived}>
                <div className="min-h-0 overflow-hidden">
                  <Tip text="Show on the canvas">
                    <button type="button" onClick={() => onJump(e.item.id)} className="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                      <Thumb src={`${imageBase(e.item.id)}?w=120`} />
                      <span className="min-w-0 flex-1 truncate">
                        {titleOf(e.item)}
                        <span className="text-muted-foreground"> {hostOf(e.item.url)}</span>
                      </span>
                    </button>
                  </Tip>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </ScrollArea>
  )
}

/** One round control: the ring is the progress, the sign inside is what pressing does. */
function Control({ imp }: { imp: Import }) {
  const { state } = imp
  if (state === "sending" || state === "offline") return null
  const running = state === "capturing" || state === "paused"
  const what = state === "capturing" ? "Pause" : state === "paused" ? "Resume" : "Dismiss"
  const share = ((imp.done + imp.failures.length) / Math.max(imp.total, 1)) * 100
  return (
    <Tip text={what}>
      <button type="button" aria-label={what} onClick={running ? imp.pause : imp.dismiss} className="import-press relative grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-white/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        {running && (
          <svg aria-hidden viewBox="0 0 32 32" className="absolute inset-0 size-full -rotate-90">
            <circle cx="16" cy="16" r="14.5" fill="none" strokeWidth="2" className="stroke-white/10" />
            <circle cx="16" cy="16" r="14.5" fill="none" strokeWidth="2" strokeLinecap="round" pathLength="100" strokeDasharray={share + " 100"} className="stroke-muted-foreground transition-[stroke-dasharray] duration-500" />
          </svg>
        )}
        {state === "capturing" ? (
          <svg aria-hidden viewBox="0 0 16 16" className="size-2.5 fill-current">
            <rect x="4" y="3.5" width="2.75" height="9" rx="1" />
            <rect x="9.25" y="3.5" width="2.75" height="9" rx="1" />
          </svg>
        ) : state === "paused" ? (
          <svg aria-hidden viewBox="0 0 16 16" className="size-2.5 fill-current">
            <path d="M5 3.8c0-.7.7-1.1 1.3-.8l6 4.2c.5.3.5 1.3 0 1.6l-6 4.2c-.6.3-1.3-.1-1.3-.8z" />
          </svg>
        ) : (
          <X className="size-3.5" />
        )}
      </button>
    </Tip>
  )
}

export function ImportStatus({ imp, expanded, barOpen, onExpand, onJump, onChanged }: Props) {
  // opened from the keyboard, or folded because the search opened: no motion
  const [byKey, setByKey] = useState(false)
  // removed here, but kept on the server until the undo has gone
  const [hidden, setHidden] = useState(() => new Set<string>())
  const { title, hint, sign, busy } = words(imp)
  const open = expanded && !barOpen
  const toggle = (keyboard: boolean) => {
    setByKey(keyboard)
    if (barOpen) (document.activeElement as HTMLElement | null)?.blur()
    onExpand(!open)
  }
  // nothing to show means no arrow and nothing to press
  const more = imp.failures.length + imp.running.length + imp.waiting.length + imp.saved.length > 0

  // the clock waits while the pointer or the keyboard is on it, or it is open
  const [held, setHeld] = useState(false)
  const leaving = imp.state === "finished" && !open && !held
  const dismiss = useRef(imp.dismiss)
  useEffect(() => void (dismiss.current = imp.dismiss))
  useEffect(() => {
    if (!leaving) return
    const t = window.setTimeout(() => dismiss.current(), FINISHED_STAYS_MS)
    return () => clearTimeout(t)
  }, [leaving])

  const failedTo = () => void toast("That did not work. Is the server running?")
  const retry = (f: Failure) => void retryFailure(f.id).then(onChanged, failedTo)
  const remove = (f: Failure) => {
    const show = () => setHidden((h) => new Set([...h].filter((id) => id !== f.id)))
    setHidden((h) => new Set(h).add(f.id))
    let undone = false
    const commit = () => {
      if (!undone) removeFailure(f.id).then(onChanged, () => (show(), failedTo()))
    }
    toast(`Removed ${hostOf(f.url)}`, { action: { label: "Undo", onClick: () => ((undone = true), show()) }, onAutoClose: commit, onDismiss: commit })
  }

  return (
    <div
      className="import mb-1 border-b border-white/8 px-1 pb-1"
      data-instant={byKey || barOpen}
      data-open={open}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      // keys pressed here are not for the search list, and Escape only closes this
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === "Escape" && open) toggle(true)
      }}
    >
      <div role="status" className="flex h-8 items-center gap-2 pr-1">
        <button type="button" disabled={!more} aria-expanded={open} onClick={(e) => toggle(e.detail === 0)} className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-sm px-2 text-left text-xs text-muted-foreground enabled:hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          {sign && (
            <span key={"sign-" + imp.state} className="import-badge flex shrink-0 [&>svg]:size-3.5">
              {sign}
            </span>
          )}
          <span key={imp.state} className={"import-word min-w-0 truncate font-medium" + (busy ? " shimmer" : "")}>
            {title}
          </span>
          {hint && <span className="truncate tabular-nums opacity-70">{hint}</span>}
          {more && <ChevronUp className="import-turn size-3.5 shrink-0" />}
        </button>
        {!barOpen && <Control imp={imp} />}
      </div>
      <div className="import-drawer" inert={!open}>
        <div className="min-h-0 overflow-hidden">
          <Details imp={imp} onJump={onJump} onRetry={retry} onRemove={remove} hidden={hidden} />
        </div>
      </div>
      {!open && !barOpen && imp.state === "capturing" && <Ticker imp={imp} />}
    </div>
  )
}
