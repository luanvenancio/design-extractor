// "Visit, then read": what a card shows while its link is captured.
//
// Visit: the server streams real frames of the page being loaded and scrolled, and a note
// per step; the card shows them as they come. Nothing here is timed.
// Read: once the capture is stored, the card plays one short pass over the finished picture:
// the eyedropper drops a labelled sample where each colour sits, then fonts and tags appear.
// It is driven by one clock and only dresses up what is already stored, so nothing waits on it.
import { hostOf, type CaptureDetail, type ProgressMsg } from "./api"

/** How long the read pass takes. The prototype's default capture was 12 s, 48% of it the visit. */
export const READ_MS = 5760
/** The card picture is at most this many times as tall as wide. */
const MAX_RATIO = 1.7
const VIEWPORT = 1080 / 1280

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a), 0, 1)
const ease = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3)
const fmt = (n: number) => Math.round(n).toLocaleString("en-US")

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, ...kids: (Node | string | null | false | undefined)[]) {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  for (const k of kids) if (k) el.append(k)
  return el
}

export type GeneratingHandle = {
  /** A step or a frame from the server. */
  progress: (msg: ProgressMsg) => void
  /** The capture is stored: play the read pass over its picture, then call onDone. */
  finish: (detail: CaptureDetail, pictureUrl: string, onDone: () => void) => void
  /** The capture failed: show why for a moment, then call onDone. */
  fail: (reason: string, onDone: () => void) => void
  /** The page is not different enough from the stored one to keep: say so for a moment, then call onDone. */
  checked: (note: string, onDone: () => void) => void
  stop: () => void
}

export function mountGenerating(root: HTMLElement, url: string, opts: { onHeight?: (h: number) => void; from?: { pictureUrl: string; height: number } }): GeneratingHandle {
  const W = root.clientWidth || 240
  const host = hostOf(url)
  const dpr = window.devicePixelRatio || 1
  const viewH = W * VIEWPORT
  // capturing an address that is already on the canvas: the card starts as the old card, dimmed, with the page loading on top
  const startH = opts.from?.height ?? viewH
  const dimmed = opts.from ? 0.45 : 0

  const frame = h("canvas", "g-frame")
  frame.width = Math.round(W * dpr)
  frame.height = Math.round(viewH * dpr)
  const base = h("div", "g-img")
  const scan = h("div", "g-scan")
  const load = h("div", "g-load")
  const addr = h("div", "g-addr", url.replace(/^https?:\/\//, ""))
  const layer = h("div", "g-layer")
  const shot = h("div", "g-shot", frame, base, layer, scan, addr, load)
  const fonts = h("dl", "g-fonts")
  const tags = h("div", "g-tags")
  const extra = h("div", "g-extra closed", fonts, tags)
  fonts.style.display = tags.style.display = "none"
  const title = h("div", "g-title", host)
  const cap = h("div", "g-cap")
  const card = h("div", "g-card", shot, extra, h("div", "g-meta", title, cap))
  root.replaceChildren(card)
  shot.style.height = startH + "px"
  if (opts.from) {
    base.style.backgroundImage = `url("${opts.from.pictureUrl}")`
    base.style.opacity = String(dimmed)
    frame.style.bottom = "auto"
    frame.style.height = viewH + "px"
  }

  const setCap = (t: string) => {
    if (cap.textContent !== t) cap.textContent = t
  }
  setCap(`Loading ${host}`)
  load.style.width = "20%"
  addr.style.opacity = "1"

  let raf = 0
  const timers: number[] = []
  const ro = new ResizeObserver(() => opts.onHeight?.(card.offsetHeight))
  ro.observe(card)
  let over = false
  const stop = () => {
    over = true
    cancelAnimationFrame(raf)
    timers.forEach(clearTimeout)
    ro.disconnect()
  }

  // ---------- visit: what the server reports ----------

  let drawn = 0
  const showFrame = (data: string) => {
    const mine = ++drawn
    const img = new Image()
    img.src = "data:image/jpeg;base64," + data
    img.decode().then(
      () => {
        // a newer frame may have been asked for while this one decoded
        if (over || mine !== drawn || finished) return
        frame.getContext("2d")!.drawImage(img, 0, 0, frame.width, frame.height)
        frame.style.opacity = "1"
        addr.style.opacity = "0"
        load.style.width = "0"
      },
      () => {}
    )
  }

  let finished = false
  const progress = (msg: ProgressMsg) => {
    if (over || finished) return
    if (msg.type === "frame") return showFrame(msg.data)
    switch (msg.stage) {
      case "loading":
        load.style.width = "40%"
        return setCap(`Loading ${host}`)
      case "loaded":
        load.style.width = "70%"
        return setCap(`Loading ${host}`)
      case "scrolling":
        return setCap(`Scrolling, ${fmt(Math.min(msg.y + 1080, msg.pageHeight))} of ${fmt(msg.pageHeight)} px`)
      case "extracting":
        return setCap("Reading the page")
      case "screenshot":
        return setCap("Taking the full-page screenshot")
      case "saving":
        return setCap("Saving")
      case "reading":
        return setCap("Reading the screenshot")
    }
  }

  // ---------- read: the eyedropper over the stored picture ----------

  const finish = (detail: CaptureDetail, pictureUrl: string, onDone: () => void) => {
    if (over || finished) return
    finished = true
    const ratio = Math.min(detail.screenshot.height / Math.max(detail.screenshot.width, 1), MAX_RATIO)
    const finalH = W * ratio
    const colors = detail.palette?.colors ?? []
    const font = (f: { family: string | null; weight: number | null } | undefined) => (f?.family ? `${f.family}${f.weight ? " " + f.weight : ""}` : null)
    if (detail.signals) {
      fonts.append(
        h("dt", undefined, "Headings"),
        h("dd", undefined, font(detail.signals.headingFont) ?? "No main heading found"),
        h("dt", undefined, "Body"),
        h("dd", undefined, font(detail.signals.bodyFont) ?? "Not detected"),
        h("dt", undefined, "Scale"),
        h("dd", undefined, `${detail.signals.typographyRatio}× headings to body`)
      )
    }
    for (const t of detail.tags) tags.append(h("span", "g-tag", t))

    base.style.backgroundImage = `url("${pictureUrl}")`
    // the picture is decoded before it replaces the last frame, so there is no empty moment
    const img = new Image()
    img.src = pictureUrl
    const ready = img.decode().catch(() => {})

    const marks = colors.map((c) => {
      const flip = c.x > 0.55
      const mark = h("div", "g-mark" + (flip ? " flip" : ""), h("i"), h("span", undefined, c.hex))
      ;(mark.firstChild as HTMLElement).style.background = c.hex
      mark.style.left = c.x * W + "px"
      mark.style.top = c.y * finalH + "px"
      layer.append(mark)
      return mark
    })

    const done = () => {
      shot.style.height = finalH + "px"
      layer.replaceChildren()
      scan.style.opacity = "0"
      extra.classList.add("closed")
      title.textContent = detail.title || host
      setCap(detail.status === "blocked" ? "Blocked: the site showed a bot check" : host)
      onDone()
    }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return void ready.then(() => !over && done())

    let settled = false
    const frameAt = (q: number) => {
      shot.style.height = startH + (finalH - startH) * ease(seg(q, 0, 0.06)) + "px"
      base.style.opacity = String(dimmed + (1 - dimmed) * seg(q, 0, 0.06))
      if (q > 0.06) frame.style.opacity = "0"
      addr.style.opacity = "0"
      load.style.width = "0"
      const r = seg(q, 0.06, 1)
      if (r < 0.58) {
        const c = r / 0.58
        const y = seg(c, 0, 0.7) * finalH
        scan.style.transform = `translateY(${y}px)`
        scan.style.opacity = c < 0.7 && colors.length ? "1" : "0"
        marks.forEach((m, i) => m.classList.toggle("in", y >= colors[i].y * finalH || c >= 0.7))
        return setCap(colors.length ? `Reading colours, ${Math.min(colors.length, Math.ceil(c * colors.length * 1.4))} of ${colors.length}` : "Reading colours")
      }
      scan.style.opacity = "0"
      marks.forEach((m) => m.classList.remove("in"))
      if (!settled) extra.classList.remove("closed")
      fonts.style.display = detail.signals ? "" : "none"
      if (r >= 0.8 && detail.tags.length) tags.style.display = ""
      if (r < 0.8) {
        Array.from(fonts.children).forEach((el, i) => el.classList.toggle("on", r >= 0.6 + Math.floor(i / 2) * 0.06))
        return setCap(detail.signals ? "Naming the fonts" : "Reading the screenshot")
      }
      Array.from(fonts.children).forEach((el) => el.classList.add("on"))
      if (r < 0.95) {
        const list = Array.from(tags.children)
        list.forEach((el, i) => el.classList.toggle("on", r >= 0.8 + (i / Math.max(1, list.length)) * 0.12))
        return setCap(list.length ? "Tagging and indexing for search" : "Indexing for search")
      }
      if (!settled) {
        settled = true
        extra.classList.add("closed")
      }
    }

    void ready.then(() => {
      if (over) return
      const start = performance.now()
      const tick = (now: number) => {
        const q = Math.min(1, (now - start) / READ_MS)
        if (q >= 1) return void done()
        frameAt(q)
        raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    })
  }

  // ---------- failure: fast, in place, with the reason ----------

  const fail = (reason: string, onDone: () => void) => {
    if (over || finished) return
    finished = true
    frame.style.opacity = "0"
    addr.style.opacity = "0"
    load.style.width = "0"
    if (!opts.from) {
      shot.style.height = W * 0.75 + "px"
      shot.classList.add("failed")
    }
    shot.append(h("div", "g-failed", h("span", undefined, "Failed")))
    setCap(reason)
    // let the failed state be read for a moment before the card moves to "Failed"
    timers.push(window.setTimeout(() => !over && onDone(), 1400))
  }

  const checked = (note: string, onDone: () => void) => {
    if (over || finished) return
    finished = true
    frame.style.opacity = "0"
    addr.style.opacity = "0"
    load.style.width = "0"
    if (!opts.from) {
      shot.style.height = W * 0.75 + "px"
      shot.classList.add("failed")
    }
    shot.append(h("div", "g-failed", h("span", undefined, "Checked")))
    setCap(note)
    timers.push(window.setTimeout(() => !over && onDone(), 1800))
  }

  return { progress, finish, fail, checked, stop }
}
