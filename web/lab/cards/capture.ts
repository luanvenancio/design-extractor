// THROWAWAY: one sweep reveals the capture; three takes on how colours and words arrive after it.
import { fetchDetail, imageBase, type CaptureDetail } from "@/lib/api"

const W = 240
const VIEW = W * (1080 / 1280)
const OUT = "cubic-bezier(0.23, 1, 0.32, 1)"
const IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)"
const calm = matchMedia("(prefers-reduced-motion: reduce)")
const host = "example.com"

const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image()
    i.onload = () => ok(i)
    i.onerror = no
    i.src = src
  })

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}

type Visit = { frames: string[]; picture: string; detail: CaptureDetail; pace: number }
type Card = { shot: HTMLElement; meta: HTMLElement; title: HTMLElement; cap: HTMLElement; height: number }
type Ending = (c: Card, v: Visit) => Promise<void>

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Runs an animation and holds its end. Under reduced motion only the opacity is kept. */
function move(e: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
  const kept = calm.matches ? frames.map((f) => ({ opacity: f.opacity ?? 1 })) : frames
  return e.animate(kept, { easing: OUT, fill: "both", ...options })
}

/** The visit, then one sweep that turns the dim page being read into the finished picture. */
async function sweep(root: HTMLElement, v: Visit): Promise<Card> {
  const shot = el("div", "alt-shot")
  const bar = el("div", "alt-bar")
  const title = el("div", "g-title", host)
  const cap = el("div", "g-cap", `Loading ${host}`)
  const meta = el("div", "g-meta")
  meta.append(title, cap)
  shot.style.height = VIEW + "px"
  shot.append(bar)
  root.append(shot, meta)
  const p = v.pace

  bar.animate([{ scale: "0 1" }, { scale: "1 1" }], { duration: (v.frames.length + 1) * 420 * p, fill: "forwards" })
  await wait(420 * p)
  const seen: HTMLImageElement[] = []
  for (const frame of v.frames) {
    const img = await load("data:image/jpeg;base64," + frame)
    img.className = "alt-frame"
    shot.insertBefore(img, bar)
    img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 * p })
    seen.push(img)
    cap.textContent = "Visiting"
    await wait(420 * p)
  }
  bar.remove()

  // what is about to be revealed has to look different from what is on screen: the visit dims first
  const d = v.detail
  const height = W * Math.min(d.screenshot.height / d.screenshot.width, 1.7)
  const ghost = el("div", "alt-full alt-ghost")
  ghost.style.backgroundImage = `url("${v.picture}")`
  shot.append(ghost)
  move(ghost, [{ opacity: 0 }, { opacity: 1 }], { duration: 300 * p })
  shot.animate([{ height: VIEW + "px" }, { height: height + "px" }], { duration: 300 * p, easing: OUT, fill: "forwards" })
  cap.textContent = "Reading the page"
  await wait(420 * p)
  seen.forEach((i) => i.remove())

  const full = el("div", "alt-full")
  full.style.backgroundImage = `url("${v.picture}")`
  const edge = el("div", "alt-edge")
  shot.append(full)
  const timing = { duration: 1500 * p, easing: IN_OUT, fill: "both" as const }
  if (calm.matches) full.animate([{ opacity: 0 }, { opacity: 1 }], timing)
  else {
    shot.append(edge)
    full.animate([{ clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0 0 0% 0)" }], timing)
    edge.animate([{ translate: `0 ${-edge.offsetHeight}px` }, { translate: `0 ${height - edge.offsetHeight}px` }], timing)
  }
  await wait(1500 * p)
  move(edge, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 * p })
  return { shot, meta, title, cap, height }
}

const colorsOf = (v: Visit) => v.detail.palette?.colors ?? []
const fontOf = (v: Visit) => v.detail.signals?.headingFont?.family ?? "Font not detected"
const swatch = (hex: string, cls: string) => {
  const s = el("i", cls)
  s.style.background = hex
  return s
}
const settle = async (c: Card, v: Visit, line: HTMLElement) => {
  await wait(2200 * v.pace)
  await move(line, [{ opacity: 1 }, { opacity: 0 }], { duration: 160 * v.pace }).finished
  c.cap.textContent = host
  move(c.cap, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 * v.pace })
}

/** 1. Each colour leaves the spot it was found on and lands under the title; the font sharpens in beside them. */
const fly: Ending = async (c, v) => {
  const line = el("div", "alt-read")
  c.cap.replaceChildren(line)
  // the colours start up on the picture: the caption must not clip them on the way down
  c.cap.style.overflow = "visible"
  const landed = colorsOf(v).map((col) => {
    const s = swatch(col.hex, "")
    line.append(s)
    return [col, s] as const
  })
  const name = el("span", "", fontOf(v))
  line.append(name)
  name.style.opacity = "0"
  const from = c.shot.getBoundingClientRect()
  landed.forEach(([col, s], i) => {
    const to = s.getBoundingClientRect()
    const dx = from.left + col.x * from.width - (to.left + to.width / 2)
    const dy = from.top + col.y * from.height - (to.top + to.height / 2)
    const start = `${dx}px ${dy}px`
    s.style.position = "relative"
    s.style.zIndex = "2"
    move(s, [{ opacity: 0, translate: start, scale: "0.8" }, { opacity: 1, translate: start, scale: "2.2", offset: 0.3 }, { opacity: 1, translate: "0 0", scale: "1" }], { duration: 750 * v.pace, delay: i * 80 * v.pace, easing: IN_OUT })
  })
  await wait((750 + landed.length * 80) * v.pace)
  move(name, [{ opacity: 0, filter: "blur(4px)", translate: "-4px 0" }, { opacity: 1, filter: "blur(0px)", translate: "0 0" }], { duration: 280 * v.pace })
  await settle(c, v, line)
}

/** 2. One palette bar, each colour as wide as its share, draws from the left; the words rise out of a mask. */
const band: Ending = async (c, v) => {
  const bar = el("div", "alt-band")
  for (const col of colorsOf(v)) {
    const s = swatch(col.hex, "")
    s.style.flexGrow = String(Math.max(col.share ?? 1, 0.04))
    bar.append(s)
  }
  c.shot.append(bar)
  move(bar, [{ opacity: 1, clipPath: "inset(-12px 100% -20px -12px)" }, { opacity: 1, clipPath: "inset(-12px -12px -20px -12px)" }], { duration: 600 * v.pace, easing: IN_OUT })
  await wait(350 * v.pace)
  const line = el("div", "alt-mask")
  const words = el("span", "", `${fontOf(v)} \u00b7 ${colorsOf(v).length} colours`)
  line.append(words)
  c.cap.replaceChildren(line)
  move(words, [{ opacity: 0, translate: "0 100%" }, { opacity: 1, translate: "0 0" }], { duration: 350 * v.pace })
  await wait(1800 * v.pace)
  move(bar, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 * v.pace })
  await settle(c, v, line)
}

/** 3. The colours open out from one stack, and the font is shown by writing the site\'s title in it. */
const fan: Ending = async (c, v) => {
  const line = el("div", "alt-read")
  c.cap.replaceChildren(line)
  const dots = colorsOf(v).map((col) => swatch(col.hex, "alt-big"))
  line.append(...dots)
  dots.forEach((s, i) => move(s, [{ opacity: 0, translate: `${-i * 9}px 0`, scale: "0.6" }, { opacity: 1, translate: "0 0", scale: "1" }], { duration: 420 * v.pace, delay: i * 45 * v.pace }))
  await wait(450 * v.pace)
  const family = fontOf(v)
  const sample = el("div", "alt-sample")
  const big = el("b", "", "Aa")
  const name = el("span", "", family)
  big.style.fontFamily = `"${family}", "Geist Variable", sans-serif`
  sample.append(big, name)
  c.shot.append(sample)
  move(sample, [{ opacity: 0, translate: "0 10px", scale: "0.96" }, { opacity: 1, translate: "0 0", scale: "1" }], { duration: 260 * v.pace })
  Array.from(name.textContent!).forEach((letter, i) => {
    if (!i) name.textContent = ""
    const s = el("em", "", letter)
    name.append(s)
    move(s, [{ opacity: 0, filter: "blur(3px)" }, { opacity: 1, filter: "blur(0px)" }], { duration: 220 * v.pace, delay: (120 + i * 35) * v.pace })
  })
  await wait(1800 * v.pace)
  move(sample, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 * v.pace })
  await settle(c, v, line)
}

const ENDINGS: [string, Ending][] = [
  ["1. Colours fly down", fly],
  ["2. Palette bar", band],
  ["3. Fan and sample", fan],
]

let stage: HTMLElement | undefined

export async function replayCapture(captureId: string, pace: number) {
  const picture = `${imageBase(captureId)}?w=480`
  const [detail, image] = await Promise.all([fetchDetail(captureId), load(picture)])
  // what the server would stream while it scrolls: five screens of the page
  const canvas = document.createElement("canvas")
  canvas.width = 480
  canvas.height = 405
  const reach = Math.max(0, (480 * image.height) / image.width - 405)
  const frames = [0, 0.25, 0.5, 0.75, 1].map((p) => {
    canvas.getContext("2d")!.drawImage(image, 0, -reach * p, 480, (480 * image.height) / image.width)
    return canvas.toDataURL("image/jpeg").split(",")[1]!
  })
  const v: Visit = { frames, picture, detail, pace }

  stage?.remove()
  stage = el("div", "lab-stage")
  stage.setAttribute("data-ui", "")
  const close = el("button", "lab-close", "Close")
  close.onclick = () => stage?.remove()
  document.body.append(stage)
  for (const [name, ending] of ENDINGS) {
    const column = el("div")
    const root = el("div")
    column.append(el("p", "", name), root)
    stage.append(column)
    void sweep(root, v).then((c) => ending(c, v))
  }
  stage.append(close)
}
