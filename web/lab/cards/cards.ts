// THROWAWAY: the real app, plus a button that replays three takes on the end of a capture.
// Hover, press, new and deleted cards were decided and now live in src/.
import "../../src/main"
import "./cards.css"
import { replayCapture } from "./capture"

const panel = document.createElement("nav")
panel.className = "lab"
panel.setAttribute("data-ui", "")
let slow = false
const button = (label: string, run: (b: HTMLButtonElement) => void) => {
  const b = document.createElement("button")
  b.textContent = label
  b.onclick = () => run(b)
  panel.append(b)
}
button("\u25b6 Replay capture", () => {
  const card = [...(window as any).__surface.gpu.cards.values()][0] // eslint-disable-line @typescript-eslint/no-explicit-any
  void replayCapture(/captures\/([^/]+)/.exec(card.base)![1]!, slow ? 3 : 1)
})
button("Slow motion: off", (b) => {
  slow = !slow
  b.textContent = `Slow motion: ${slow ? "on" : "off"}`
})
document.body.append(panel)
