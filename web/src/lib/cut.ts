// Cutting a line to the room it has. Whole characters only (an emoji is several code units),
// and an address is cut in the middle: its end says whose it is.
const graphemes = new Intl.Segmenter()

/** An address as a card writes it, as against a title: one word with a dot in it. */
export const isAddress = (s: string) => !/\s/.test(s) && /[^.]\.[^.]/.test(s)

export function cut(text: string, max: number, width: (s: string) => number, at: "end" | "middle" = "end"): string {
  if (width(text) <= max) return text
  const all = Array.from(graphemes.segment(text), (g) => g.segment)
  const keeping = (n: number) => {
    const head = at === "end" ? n : Math.floor(n * 0.4)
    const start = all.slice(0, head).join("")
    return (at === "end" ? start.trimEnd() : start) + "…" + all.slice(all.length - (n - head)).join("")
  }
  let lo = 0
  let hi = all.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (width(keeping(mid)) <= max) lo = mid
    else hi = mid - 1
  }
  return keeping(lo)
}
