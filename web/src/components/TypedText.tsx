// What is typed in the search bar. It lives beside the bar: held by the canvas, every key
// re-rendered the canvas, which then read all its cards again.
import { useLayoutEffect, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react"

export type SetText = Dispatch<SetStateAction<string>>

export function TypedText({ set, render }: { /** filled with what changes the text from outside */ set: RefObject<SetText>; render: (text: string, setText: SetText) => ReactNode }) {
  const [text, setText] = useState("")
  useLayoutEffect(() => {
    set.current = setText
  }, [set])
  return render(text, setText)
}
