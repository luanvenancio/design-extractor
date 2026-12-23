// What is drawn over the cards, which the GPU draws: rings and washes.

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
