// What is drawn over the cards, which the GPU draws: rings and washes, the selection rectangle
// and the bar of the selection. The card's own Add button is in CardBar.
import { X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Kbd } from "@/components/ui/kbd"
import { FLOAT, ROUND_BTN } from "./chrome"

export type Box = { x: number; y: number; w: number; h: number }

/** A ring for a card a pointed-at set holds or that is selected, a wash for one it does not hold. */
export type Mark = { id: string; cls: "ring" | "dim"; tick?: boolean }

/** Inside the world: placed in world units each frame, by the card's id. */
export function CardMarks({ marks }: { marks: Mark[] }) {
  return marks.map((m) => (
    <div key={m.id} className={`set-mark ${m.cls}`} data-follow={m.id}>
      {m.tick && <i>✓</i>}
    </div>
  ))
}

export const Lasso = ({ box }: { box: Box }) => <div className="set-lasso" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />

export function SelectionBar({ count, onSets, onClear }: { count: number; onSets: () => void; onClear: () => void }) {
  return (
    <div data-ui className={`absolute bottom-[64px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 py-1 pr-1 pl-3 text-xs whitespace-nowrap ${FLOAT}`}>
      <span className="tabular-nums">{count} selected</span>
      <Button size="xs" variant="secondary" onClick={onSets}>
        Add to set <Kbd>S</Kbd>
      </Button>
      <Button size="icon-xs" variant="ghost" className={ROUND_BTN} aria-label="Clear selection" onClick={onClear}>
        <X />
      </Button>
    </div>
  )
}
