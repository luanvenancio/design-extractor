import { useEffect, useRef, useState } from "react"

/** Copies, and says so for a moment where the click was. */
export function useCopied() {
  const [copied, setCopied] = useState("")
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {})
    clearTimeout(timer.current)
    setCopied(text)
    timer.current = window.setTimeout(() => setCopied(""), 1400)
  }
  return [copied, copy] as const
}
export type Copier = ReturnType<typeof useCopied>
