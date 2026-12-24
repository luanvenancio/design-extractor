// Which part of the page is current. A part that was chosen stays current until the person moves
// the page themselves: the scroll position cannot say it, because two parts can sit at the same
// height, the last ones cannot be scrolled to the top, and a smooth scroll passes the others.
import { useState } from "react"

import type { Section } from "@/lib/api"

export function usePart(sections: Section[], line: number) {
  const [chosen, setChosen] = useState<number | null>(null)
  const under = sections.reduce((found, s, i) => (s.top <= line ? i : found), 0)
  const picked = chosen !== null && chosen < sections.length ? chosen : null
  return {
    current: picked ?? under,
    /** The chosen part, to outline on the picture: seen even when nothing could be scrolled. */
    chosen: picked === null ? undefined : sections[picked],
    choose: setChosen,
    /** Put on the scrolling picture: moving it by hand gives the choice back to the scroll position. */
    release: { onWheel: () => setChosen(null), onPointerDown: () => setChosen(null), onKeyDown: () => setChosen(null) },
  }
}
