// Whether the library is in hand. `seq` numbers the requests for the list: an answer to one no
// newer than the last applied returns the state it was given, so lists never go back in time.

export type LibraryState<T> =
  | { at: "loading"; seq: number }
  | { at: "ready"; seq: number; items: T[] }
  /** nothing was ever loaded */
  | { at: "failed"; seq: number; error: string; failures: number }
  /** what was last loaded stays on screen */
  | { at: "stale"; seq: number; items: T[]; error: string; failures: number }

export type LibraryEvent<T> = { type: "loaded"; seq: number; items: T[] } | { type: "failed"; seq: number; error: string }

export const loading = { at: "loading" as const, seq: 0 }

export function libraryReducer<T>(s: LibraryState<T>, e: LibraryEvent<T>): LibraryState<T> {
  if (e.seq <= s.seq) return s
  if (e.type === "loaded") return { at: "ready", seq: e.seq, items: e.items }
  const failures = 1 + (s.at === "failed" || s.at === "stale" ? s.failures : 0)
  const failure = { seq: e.seq, error: e.error, failures }
  return s.at === "ready" || s.at === "stale" ? { at: "stale", items: s.items, ...failure } : { at: "failed", ...failure }
}

const NONE: never[] = []

export const view = <T>(s: LibraryState<T>): { items: T[]; loaded: boolean; error: string | null } => ({
  items: s.at === "ready" || s.at === "stale" ? s.items : NONE,
  loaded: s.at !== "loading",
  error: s.at === "failed" || s.at === "stale" ? s.error : null,
})

/** How long to wait before asking again, or null when nothing went wrong. */
export const retryIn = <T>(s: LibraryState<T>): number | null => (s.at === "failed" || s.at === "stale" ? Math.min(2000 * 2 ** (s.failures - 1), 30_000) : null)
