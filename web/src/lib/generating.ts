// "Visit, then read": what a card shows while its link is captured.
//
// Visit: the server streams real frames of the page being loaded and scrolled, and a note
// per step; the card shows them as they come. Nothing here is timed.
// Read: once the capture is stored, the visit dims and one sweep uncovers the finished picture;
// a bar of its palette draws across it, and the font and colour count rise into the caption.
// It only dresses up what is already stored, so nothing waits on it.
import { hostOf, type CaptureDetail, type ProgressMsg } from "./api"

const OUT = "cubic-bezier(0.23, 1, 0.32, 1)"
const IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)"
/** The card picture is at most this many times as tall as wide. */
const MAX_RATIO = 1.7
const VIEWPORT = 1080 / 1280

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
  const load = h("div", "g-load")
  const addr = h("div", "g-addr", url.replace(/^https?:\/\//, ""))
  const shot = h("div", "g-shot", frame, base, addr, load)
  const title = h("div", "g-title", host)
  const cap = h("div", "g-cap")
  const card = h("div", "g-card", shot, h("div", "g-meta", title, cap))
  root.replaceChildren(card)
  // a new card grows into its place; one that starts on top of an old card is already there
  if (!opts.from) {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches
    card.animate([{ opacity: 0, ...(still ? {} : { scale: "0.96" }) }, { opacity: 1, ...(still ? {} : { scale: "1" }) }], { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" })
  }
  shot.style.height = startH + "px"
  if (opts.from) {
    base.style.backgroundImage = `url("${opts.from.pictureUrl}")`
    base.style.opacity = String(dimmed)
    frame.style.bottom = "auto"
    frame.style.height = viewH + "px"
  }

  // a light passes over the words while something is being done; it goes when the words are a result
  const working = (on: boolean) => cap.classList.toggle("working", on)
  let said = ""
  const setCap = (t: string) => {
    if (cap.textContent === t) return
    cap.textContent = t
    // a new step rises into place; a count that only goes up does not
    const step = t.replace(/[\d,.]+/g, "")
    if (said && step !== said && !matchMedia("(prefers-reduced-motion: reduce)").matches) cap.animate([{ opacity: 0, translate: "0 5px" }, { opacity: 1, translate: "0 0" }], { duration: 180, easing: OUT })
    said = step
  }
  working(true)
  setCap(`Loading ${host}`)
  load.style.width = "20%"
  addr.style.opacity = "1"

  const timers: number[] = []
  const ro = new ResizeObserver(() => opts.onHeight?.(card.offsetHeight))
  ro.observe(card)
  let over = false
  const stop = () => {
    over = true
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

  // ---------- read: the sweep over the stored picture ----------

  const finish = (detail: CaptureDetail, pictureUrl: string, onDone: () => void) => {
    if (over || finished) return
    finished = true
    const ratio = Math.min(detail.screenshot.height / Math.max(detail.screenshot.width, 1), MAX_RATIO)
    const finalH = W * ratio
    const colors = detail.palette?.colors ?? []

    const done = () => {
      working(false)
      shot.style.height = finalH + "px"
      title.textContent = detail.title || host
      setCap(detail.status === "blocked" ? "Blocked: the site showed a bot check" : host)
      onDone()
    }

    // the picture is decoded before it is shown, so there is no empty moment
    const img = new Image()
    img.src = pictureUrl
    const ready = img.decode().catch(() => {})
    if (matchMedia("(prefers-reduced-motion: reduce)").matches)
      return void ready.then(() => {
        if (over) return
        base.style.backgroundImage = `url("${pictureUrl}")`
        base.style.opacity = "1"
        frame.style.opacity = "0"
        done()
      })

    const after = (ms: number, then: () => void) => timers.push(window.setTimeout(() => !over && then(), ms))
    const picture = (cls: string) => {
      const el = h("div", cls)
      el.style.backgroundImage = `url("${pictureUrl}")`
      shot.append(el)
      return el
    }

    void ready.then(() => {
      if (over) return
      addr.style.opacity = "0"
      load.style.width = "0"
      setCap("Reading the page")
      // what the sweep uncovers has to look unlike what it covers: the visit dims first
      const dim = picture("g-full g-dim")
      dim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: OUT })
      shot.animate([{ height: startH + "px" }, { height: finalH + "px" }], { duration: 300, easing: OUT })
      shot.style.height = finalH + "px"

      after(420, () => {
        const full = picture("g-full")
        const edge = h("div", "g-edge")
        shot.append(edge)
        const sweep = { duration: 1500, easing: IN_OUT, fill: "both" as const }
        full.animate([{ clipPath: "inset(0 0 100% 0)" }, { clipPath: "inset(0 0 0% 0)" }], sweep)
        edge.animate([{ translate: `0 ${-edge.offsetHeight}px` }, { translate: `0 ${finalH - edge.offsetHeight}px` }], sweep)

        after(1500, () => {
          edge.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "forwards" })
          const band = h("div", "g-band")
          for (const c of colors) {
            const part = h("i")
            part.style.background = c.hex
            part.style.flexGrow = String(Math.max(c.share, 0.04))
            band.append(part)
          }
          if (colors.length) {
            shot.append(band)
            // the negative insets leave the bar's outline and shadow unclipped
            band.animate([{ clipPath: "inset(-12px 100% -20px -12px)" }, { clipPath: "inset(-12px -12px -20px -12px)" }], { duration: 600, easing: IN_OUT, fill: "both" })
          }
          after(350, () => {
            const font = detail.signals?.headingFont?.family
            const count = colors.length ? `${colors.length} ${colors.length === 1 ? "colour" : "colours"}` : null
            working(false)
            const words = h("span", undefined, [font, count].filter(Boolean).join(" \u00b7 ") || host)
            cap.replaceChildren(words)
            words.animate([{ opacity: 0, translate: "0 100%" }, { opacity: 1, translate: "0 0" }], { duration: 350, easing: OUT, fill: "both" })

            after(1800, () => {
              band.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "forwards" })
              after(200, done)
            })
          })
        })
      })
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
    working(false)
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
    working(false)
    setCap(note)
    timers.push(window.setTimeout(() => !over && onDone(), 1800))
  }

  return { progress, finish, fail, checked, stop }
}
