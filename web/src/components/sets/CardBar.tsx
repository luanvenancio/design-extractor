// Add, added and remove on a card: a soft shade at the foot of its picture and one button.
// It never names a set: which one is asked for when it is pressed.
import { useState } from "react"
import { Check, Plus, X } from "lucide-react"

export type BarState = "add" | "added"

/**
 * The frame is the card's picture in screen pixels, placed by the canvas in the frame it draws
 * (data-follow). What fits in it is decided by CSS from that width, so it changes during a zoom.
 */
export function CardBar({ id, state, removes, leaving, onPress }: { leaving?: boolean; id: string; state: BarState; /** pressing "Added" takes it out, of the set that is open; else it opens the list of sets */ removes: boolean; onPress: () => void }) {
  // right after adding, the button says so until the pointer leaves it: offering "Remove" under
  // the finger that has just pressed "Add" reads as taking the answer back
  const [fresh, setFresh] = useState(false)
  const Sign = state === "add" ? Plus : Check
  const word = state === "add" ? "Add to set" : "Added"
  const press = () => {
    setFresh(state === "add")
    onPress()
  }
  return (
    <div className="card-add" data-follow={id} data-leaving={leaving || undefined}>
      <div className="ca-shade" />
      <div className="ca-row">
        <button data-ui className="ca-act" data-state={state} data-fresh={fresh || !removes || undefined} aria-label={state === "add" ? word : removes ? "Added, press to remove" : "Added, press to change"} onClick={press} onPointerLeave={() => setFresh(false)}>
          {/* keyed by state, so a change of answer is seen to happen */}
          <span key={state} className="ca-face">
            <Sign />
            <span>{word}</span>
          </span>
          {state === "added" && removes && (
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
