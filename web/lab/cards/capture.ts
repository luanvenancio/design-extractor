// THROWAWAY: the current "capture in progress" card beside two other takes on it, fed the same visit.
import { fetchDetail, imageBase, type CaptureDetail } from "@/lib/api"
import { mountGenerating } from "@/lib/generating"

const W = 240
const VIEW = W * (1080 / 1280)
const EASE = "cubic-bezier(0.23, 1, 0.32, 1)"
const calm = matchMedia("(prefers-reduced-motion: reduce)")

const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image()
    i.onload = () => ok(i)
    i.onerror = no
    i.src = src
  })

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = "") => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}

type Visit = { frames: string[]; picture: string; detail: CaptureDetail; pace: number }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const host = "example.com"

// the two alternatives share the card and the visit; only the ending differs
function card(root: HTMLElement) {
  const shot = el("div", "alt-shot")
  const bar = el("div", "alt-bar")
  const cap = el("div", "g-cap", `Loading ${host}`)
  const meta = el("div", "g-meta")
  meta.append(el("div", "g-title", host), cap)
  shot.style.height = VIEW + "px"
  shot.append(bar)
  root.append(shot, meta)
  return { shot, bar, cap }
}

async function visit(c: ReturnType<typeof card>, v: Visit) {
  c.bar.animate([{ scale: "0 1" }, { scale: "1 1" }], { duration: (v.frames.length + 1) * 450 * v.pace, fill: "forwards" })
  await wait(450 * v.pace)
  for (const [i, frame] of v.frames.entries()) {
    const img = await load("data:image/jpeg;base64," + frame)
    img.className = "alt-frame"
    c.shot.insertBefore(img, c.bar)
    // each frame fades over the last, so the scroll reads as one movement
    img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 * v.pace, easing: "ease" })
    c.cap.textContent = `Visiting, ${i + 1} of ${v.frames.length}`
    await wait(450 * v.pace)
  }
  c.bar.remove()
}

/** The picture unrolls once; its colours fly into a strip on it; the font is named. Nothing is added below the card. */
async function collect(root: HTMLElement, v: Visit) {
  const c = card(root)
  await visit(c, v)
  const d = v.detail
  const H = W * Math.min(d.screenshot.height / d.screenshot.width, 1.7)
  const full = el("div", "alt-full")
  full.style.backgroundImage = `url("${v.picture}")`
  c.shot.append(full)
  c.cap.textContent = "Reading colours"
  full.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 * v.pace, fill: "both" })
  c.shot.animate([{ height: VIEW + "px" }, { height: H + "px" }], { duration: 320 * v.pace, easing: EASE, fill: "forwards" })
  await wait(350 * v.pace)

  const strip = el("div", "alt-strip")
  c.shot.append(strip)
  strip.animate([{ opacity: 0, translate: "0 8px" }, { opacity: 1, translate: "0 0" }], { duration: 200 * v.pace, easing: EASE })
  const colors = d.palette?.colors ?? []
  const size = 22
  const gap = 6
  const left = (W - colors.length * (size + gap) + gap) / 2
  const dots = colors.map((col, i) => {
    const dot = el("i", "alt-dot")
    dot.style.background = col.hex
    const x = left + i * (size + gap)
    const y = H - size - 16
    dot.style.left = x + "px"
    dot.style.top = y + "px"
    c.shot.append(dot)
    // from where the colour was found to its place in the strip
    const from = `${col.x * W - x - size / 2}px ${col.y * H - y - size / 2}px`
    dot.animate(calm.matches ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, translate: from, scale: "1.5" }, { opacity: 1, translate: from, scale: "1.5", offset: 0.25 }, { opacity: 1, translate: "0 0", scale: "1" }], { duration: 650 * v.pace, delay: (200 + i * 110) * v.pace, easing: "cubic-bezier(0.77, 0, 0.175, 1)", fill: "both" })
    return dot
  })
  await wait((200 + colors.length * 110 + 700) * v.pace)

  const family = d.signals?.headingFont?.family
  const chip = el("div", "alt-font")
  if (family) {
    chip.append(el("b", "", "Aa"), el("span", "", family))
    c.shot.append(chip)
    chip.animate([{ opacity: 0, translate: "0 8px" }, { opacity: 1, translate: "0 0" }], { duration: 220 * v.pace, easing: EASE })
    c.cap.textContent = "Naming the fonts"
    await wait(900 * v.pace)
  }
  for (const e of [strip, chip, ...dots]) e.animate([{ opacity: 0 }], { duration: 250 * v.pace, fill: "forwards" })
  c.cap.textContent = host
}

/** A single sweep turns the visit into the saved picture; what was read is left under the title. */
async function sweep(root: HTMLElement, v: Visit) {
  const c = card(root)
  await visit(c, v)
  const d = v.detail
  const H = W * Math.min(d.screenshot.height / d.screenshot.width, 1.7)
  const full = el("div", "alt-full")
  full.style.backgroundImage = `url("${v.picture}")`
  const edge = el("div", "alt-edge")
  c.shot.append(full, edge)
  c.cap.textContent = "Reading the page"
  const timing = { duration: 1100 * v.pace, easing: "cubic-bezier(0.77, 0, 0.175, 1)", fill: "both" as const }
  c.shot.animate([{ height: VIEW + "px" }, { height: H + "px" }], { ...timing, duration: 500 * v.pace })
  if (calm.matches) full.animate([{ opacity: 0 }, { opacity: 1 }], timing)
  else {
    full.animate([{ clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0 0 0% 0)" }], timing)
    edge.animate([{ translate: "0 0", opacity: 1 }, { translate: `0 ${H}px`, opacity: 1 }], timing)
  }
  await wait(1150 * v.pace)
  edge.remove()
  const row = el("div", "alt-read")
  for (const col of d.palette?.colors ?? []) {
    const dot = el("i", "")
    dot.style.background = col.hex
    row.append(dot)
  }
  const family = d.signals?.headingFont?.family
  if (family) row.append(el("span", "", family))
  c.cap.replaceChildren(row)
  // one after another, short enough to read as a single gesture
  Array.from(row.children).forEach((e, i) => e.animate([{ opacity: 0, translate: "0 4px" }, { opacity: 1, translate: "0 0" }], { duration: 200 * v.pace, delay: i * 45 * v.pace, easing: EASE, fill: "both" }))
  await wait(1800 * v.pace)
  c.cap.textContent = host
}

let running = false

export async function replayCapture(captureId: string, pace: number) {
  if (running) return
  running = true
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

  const stage = el("div", "lab-stage")
  stage.setAttribute("data-ui", "")
  const close = el("button", "lab-close", "Close")
  close.onclick = () => {
    stage.remove()
    running = false
  }
  document.body.append(stage)
  const column = (name: string) => {
    const col = el("div", "")
    const root = el("div", "")
    col.append(el("p", "", name), root)
    stage.append(col)
    return root
  }

  const now = mountGenerating(column("Now"), `https://${host}`, {})
  void (async () => {
    await wait(450 * pace)
    for (const [i, data] of frames.entries()) {
      now.progress({ type: "frame", data } as never)
      now.progress({ type: "progress", stage: "scrolling", y: i * 1080, pageHeight: 5400 } as never)
      await wait(450 * pace)
    }
    now.finish(detail, picture, () => {})
  })()
  void collect(column("A: colours collect"), v)
  void sweep(column("B: one sweep"), v)
  stage.append(close)
}
