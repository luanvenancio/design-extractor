// Where a search is. `seq` names the request a state belongs to: an answer or a timer for
// any other one returns the state it was given, so the caller can tell it was too late.

export type SearchState<R> =
  | { at: "idle"; seq: number }
  | { at: "searching"; seq: number; slow: boolean }
  | { at: "results"; seq: number; results: R }
  /** "More like this" is loading. `behind` is what stays on screen until it answers. */
  | { at: "similar"; seq: number; behind: R | null }

export type SearchEvent<R> =
  | { type: "search" }
  | { type: "clear" }
  | { type: "slow"; seq: number }
  | { type: "found"; seq: number; results: R }
  | { type: "failed"; seq: number }
  | { type: "similar" }
  | { type: "similarFound"; seq: number; results: R }
  /** nothing looks like it, or looking failed */
  | { type: "similarNothing"; seq: number }

export const idle = { at: "idle", seq: 0 } as const

export const shown = <R>(s: SearchState<R>): R | null => (s.at === "results" ? s.results : s.at === "similar" ? s.behind : null)
export const isSearching = <R>(s: SearchState<R>) => s.at === "searching"
export const isSlow = <R>(s: SearchState<R>) => s.at === "searching" && s.slow
/** There is something to clear. */
export const isActive = <R>(s: SearchState<R>) => isSearching(s) || shown(s) !== null

export function searchReducer<R>(s: SearchState<R>, e: SearchEvent<R>): SearchState<R> {
  switch (e.type) {
    case "search":
      return { at: "searching", seq: s.seq + 1, slow: false }
    case "clear":
      return { at: "idle", seq: s.seq + 1 }
    case "similar":
      return { at: "similar", seq: s.seq + 1, behind: shown(s) }
  }
  if (e.seq !== s.seq) return s
  switch (e.type) {
    case "slow":
      return s.at === "searching" && !s.slow ? { ...s, slow: true } : s
    case "found":
      return s.at === "searching" ? { at: "results", seq: s.seq, results: e.results } : s
    case "failed":
      return s.at === "searching" ? { at: "idle", seq: s.seq } : s
    case "similarFound":
      return s.at === "similar" ? { at: "results", seq: s.seq, results: e.results } : s
    case "similarNothing":
      if (s.at !== "similar") return s
      return s.behind === null ? { at: "idle", seq: s.seq } : { at: "results", seq: s.seq, results: s.behind }
  }
}
