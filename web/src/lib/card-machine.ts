// Where the card of a capture being made is. A state that is returned unchanged means the event
// had nothing to say to it, so a step that arrives late never brings a finished card back.
// Whether the server can be reached is not part of it: that is shown over whatever this says.
import type { Job } from "./api"

/** What a running capture reports, apart from its frames. */
export type Step =
  | { stage: "loading" | "extracting" | "screenshot" | "saving" | "reading" }
  | { stage: "loaded" }
  | { stage: "scrolling"; y: number; pageHeight: number }

export type CardState =
  /** queued: nothing has started */
  | { at: "waiting" }
  | { at: "visiting"; step: Step }
  /** stored: the read pass plays over the picture */
  | { at: "reading"; captureId: string }
  /** nothing was kept: the card says why for a moment */
  | { at: "leaving"; why: "failed" }
  | { at: "leaving"; why: "unchanged"; capturedAt: number }
  /** the real card takes its place */
  | { at: "gone" }

type JobNews = Pick<Job, "state" | "captureId" | "capturedAt">

export type CardEvent =
  | { type: "job"; job: JobNews }
  | { type: "step"; step: Step }
  /** the last moment of `reading` or `leaving` has been seen */
  | { type: "played" }

const gone: CardState = { at: "gone" }

export function cardReducer(s: CardState, e: CardEvent): CardState {
  const open = s.at === "waiting" || s.at === "visiting"
  if (e.type === "step") return open ? { at: "visiting", step: e.step } : s
  if (e.type === "played") return s.at === "reading" || s.at === "leaving" ? gone : s
  const { state, captureId, capturedAt } = e.job
  if (state === "cancelled") return s.at === "gone" ? s : gone
  if (!open) return s
  if (state === "queued") return s.at === "waiting" ? s : { at: "waiting" }
  if (state === "running") return s.at === "visiting" ? s : { at: "visiting", step: { stage: "loading" } }
  if (state === "failed") return { at: "leaving", why: "failed" }
  if (state === "unchanged") return { at: "leaving", why: "unchanged", capturedAt: capturedAt ?? 0 }
  return captureId ? { at: "reading", captureId } : s
}

/** The card of a job as it first appears: it may be well under way. */
export const cardFor = (job: JobNews): CardState => cardReducer({ at: "waiting" }, { type: "job", job })
