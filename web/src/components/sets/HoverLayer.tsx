// What follows the pointer from card to card. It holds that state itself: in the canvas, every
// card the pointer crossed re-rendered the canvas, which then read all its cards again.
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"

export function HoverLayer({ hover, render, placed }: { /** filled with what to call when the card under the pointer changes */ hover: RefObject<(id: string | null) => void>; /** `left` is the card just left, whose button fades out */ render: (over: string | null, left: string | null) => ReactNode; /** puts what was drawn where its card is */ placed: () => void }) {
  const [over, setOver] = useState<string | null>(null)
  const [left, setLeft] = useState<string | null>(null)
  const last = useRef<string | null>(null)
  useLayoutEffect(() => {
    hover.current = setOver
  }, [hover])
  useLayoutEffect(() => {
    setLeft(last.current)
    last.current = over
    const t = window.setTimeout(() => setLeft(null), 120)
    return () => window.clearTimeout(t)
  }, [over])
  useLayoutEffect(() => placed())
  return render(over, left)
}
