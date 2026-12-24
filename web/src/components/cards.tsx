// What a canvas node can be. A captured card is drawn on the GPU canvas (see canvas/gpu.ts);
// its element only declares where the picture lives and what the words are.
import { memo, useEffect, useReducer, useRef } from "react"

import { CARD_SIZES, PAGE_WIDTH, fetchDetail, hostOf, imageBase, titleOf, watchJob, type Capture, type Failure, type Job, type SectionHit } from "@/lib/api"
import { addressOf, readableHost } from "@/lib/links"
import { isAddress } from "@/lib/cut"
import { mountGenerating, type GeneratingHandle } from "@/lib/generating"
import { cardFor, cardReducer } from "@/lib/card-machine"

// "Partial" is left to the details panel, which says what is missing; a blocked page's picture is not the site's
const FLAG: Record<string, string> = { blocked: "Blocked" }
const SIZES = CARD_SIZES.join(",")

export const shortDate = (t: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(t)

export const CARD_MAX_RATIO = 1.7
export const captureRatio = (c: Capture) => Math.min(c.height / Math.max(c.width, 1), CARD_MAX_RATIO)

export const sectionRatio = (s: SectionHit) => Math.min(s.height / PAGE_WIDTH, CARD_MAX_RATIO)

/** An address on one line, cut in the middle when it is too long. */
function Address({ text }: { text: string }) {
  if (!isAddress(text) || text.length <= 24) return text
  return (
    <span className="mid">
      <span>{text.slice(0, -18)}</span>
      <span>{text.slice(-18)}</span>
    </span>
  )
}

// Memoised: the canvas re-renders on every selection, and with hundreds of cards that must
// not touch the ones that did not change.
export const CaptureCard = memo(function CaptureCard({ capture, selected, first, part, lead }: { capture: Capture; selected: boolean; /** the first card of its site, which says how many pages there are */ lead: boolean; first?: string | undefined; /** the part of the page a search found: shown instead of the top */ part?: SectionHit | undefined }) {
  const ratio = part ? sectionRatio(part) : captureRatio(capture)
  const site = readableHost(hostOf(capture.url))
  // an older version found by a search says which one it is: date first, as a long host is cut in the middle
  const sub = capture.older ? `${shortDate(capture.capturedAt)} · ${site}` : capture.versions > 1 ? `${site} · ${capture.versions} versions` : site
  return (
    <button className="card" data-selected={selected}>
      <div className="card-shot pic" style={{ aspectRatio: `1 / ${ratio}` }}>
        {/* left empty on purpose: the canvas surface owns the picture (a texture on the GPU canvas).
            `first` is a picture the page already holds, shown until the texture is ready. */}
        <div data-base={part?.image ?? imageBase(capture.id)} data-sizes={SIZES} data-ratio={ratio} data-first={part ? undefined : first} />
        {FLAG[capture.status] && <span className="card-flag">{FLAG[capture.status]}</span>}
        {lead && capture.pages >= 2 && <span className="card-pages">{capture.pages}</span>}
      </div>
      <div className="card-meta">
        <div className="card-title">{titleOf(capture)}</div>
        {/* an older version found by a search says which one it is */}
        <div className="card-sub">{sub}</div>
      </div>
    </button>
  )
})

export const FailedCard = memo(function FailedCard({ failure, selected }: { failure: Failure; selected: boolean }) {
  return (
    <button className="card failed" data-selected={selected}>
      {/* shorter than the others' 0.75, by what the second line of the reason takes: the card's height is the same */}
      <div className="card-shot hatch" style={{ aspectRatio: "1 / 0.675" }}>
        <span>Failed</span>
      </div>
      <div className="card-meta">
        <div className="card-title">
          <Address text={addressOf(failure.url)} />
        </div>
        <div className="card-sub">{failure.reason}</div>
      </div>
    </button>
  )
})

/** A link being captured. `card-machine` says where it is; the drawing is imperative: one clock, no React render per frame. */
export function GeneratingCard({ job, failure, connected, from, onHeight, onDone }: { job: Job; failure: Failure | undefined; connected: boolean; /** The card this capture is made on top of, when the address is already on the canvas. */ from?: { capture: Capture; height: number; lead: boolean } | undefined; onHeight: (id: string, h: number) => void; onDone: (job: Job) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const handle = useRef<GeneratingHandle | null>(null)
  const live = useRef({ onHeight, onDone, job })
  live.current = { onHeight, onDone, job }
  const [card, send] = useReducer(cardReducer, job, cardFor)

  useEffect(() => {
    const id = `job:${job.id}`
    const g = mountGenerating(ref.current!, job.url, { onHeight: (h) => live.current.onHeight(id, h), ...(from ? { from: { pictureUrl: `${imageBase(from.capture.id)}?w=480`, height: from.height, title: titleOf(from.capture), flag: FLAG[from.capture.status], pages: from.lead && from.capture.pages >= 2 ? String(from.capture.pages) : undefined } } : {}) })
    handle.current = g
    const unwatch = watchJob(job.id, (msg) => (msg.type === "frame" ? g.frame(msg.data) : send({ type: "step", step: msg })))
    return () => {
      unwatch()
      g.stop()
      handle.current = null
    }
    // one card per job: it does not restart when the job's state changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id])

  useEffect(() => send({ type: "job", job }), [job])

  // what each state looks like
  useEffect(() => {
    const g = handle.current
    if (!g) return
    const played = () => send({ type: "played" })
    switch (card.at) {
      case "waiting":
        g.wait()
        return g.online(connected)
      case "visiting":
        g.step(card.step)
        return g.online(connected)
      case "reading": {
        g.online(true)
        const { captureId } = card
        // the capture is stored either way; without its details the card simply becomes the real one
        return void fetchDetail(captureId).then((detail) => g.finish(detail, `${imageBase(captureId)}?w=480`, played), played)
      }
      case "leaving": {
        g.online(true)
        if (card.why === "unchanged") return g.checked(`Unchanged since ${shortDate(card.capturedAt)}`, played)
        // the reason comes with the next list; the card does not wait long for it
        const reason = failure?.reason
        const timer = window.setTimeout(() => g.fail(reason ?? "The page could not be captured.", played), reason ? 0 : 1500)
        return () => window.clearTimeout(timer)
      }
      case "gone":
        return live.current.onDone(live.current.job)
    }
  }, [card, connected, failure?.reason, job.id])

  return <div ref={ref} />
}
