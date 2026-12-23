import { useState } from "react"
// PROTOTYPE, throwaway. Add, added and remove on a card: a soft shade at the foot of its picture,
// the action on the right and, once a set is chosen, its name on the left.
import { Check, ChevronDown, Plus, X } from "lucide-react"

export type BarState = "add" | "added"

/**
 * The frame is the card's picture in screen pixels, placed by the canvas in the frame it draws
 * (data-follow). What fits in it is decided by CSS from that width, so it changes during a zoom.
 */
export function CardBar({ id, state, set, leaving, onPress, onChoose }: { leaving?: boolean; id: string; state: BarState; /** the chosen set's name, shown only under the pointer */ set?: string | undefined; onPress: () => void; onChoose?: (() => void) | undefined }) {
  // right after adding, the button says so until the pointer leaves it: offering "Remove" under
  // the finger that has just pressed "Add" reads as taking the answer back
  const [fresh, setFresh] = useState(false)
  const Sign = state === "add" ? Plus : Check
  const word = state === "add" ? "Add" : "Added"
  const press = () => {
    setFresh(state === "add")
    onPress()
  }
  return (
    <div className="card-add" data-follow={id} data-leaving={leaving || undefined}>
      <div className="ca-shade" />
      <div className="ca-row">
        {onChoose && set && (
          <button data-ui className="ca-set" aria-label="Choose another set" title={`${set}: choose another set`} onClick={onChoose}>
            <span>{set}</span>
            <ChevronDown />
          </button>
        )}
        <button data-ui className="ca-act" data-state={state} data-fresh={fresh || undefined} aria-label={state === "add" ? (set ? `Add to ${set}` : "Add to set") : `Added${set ? ` to ${set}` : ""}, press to remove`} onClick={press} onPointerLeave={() => setFresh(false)}>
          {/* keyed by state, so a change of answer is seen to happen */}
          <span key={state} className="ca-face">
            <Sign />
            <span>{word}</span>
          </span>
          {state === "added" && (
            <span className="ca-face ca-undo">
              <X />
              <span>Remove</span>
            </span>
          )}
        </button>
      </div>
    </div>
  )
}
