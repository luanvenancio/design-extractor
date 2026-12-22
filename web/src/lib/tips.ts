// Tips come when they are useful, once each, and never again. What was seen is kept in this browser.
import { toast } from "sonner"

const KEY = "design-extractor.tips-seen"

const seen = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]")
  } catch {
    return []
  }
}

/** Shows the tip unless it was shown before. Returns whether it was shown. */
export function showTip(id: string, text: string): boolean {
  const done = seen()
  if (done.includes(id)) return false
  try {
    localStorage.setItem(KEY, JSON.stringify([...done, id]))
  } catch {
    // private window: the tip may come again next time
  }
  toast(text, { id: "tip-" + id, duration: 9000 })
  return true
}
