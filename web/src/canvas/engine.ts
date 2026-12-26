// The canvas surface: camera + node motion.
//
// This file is the renderer boundary. Everything above it only says WHERE things should be
// (setTargets) and WHERE to look (flyTo / fit); this file decides how they get there and
// how they are drawn.
//
// Card pictures and text are drawn on a PixiJS canvas (see gpu.ts). Elements remain only for
// what has to be live content or a control, and only for the cards near the view. (A DOM
// renderer was compared against this one and dropped: it topped out well under the refresh
// rate of a fast display at a few hundred cards.)
//
// When the view rearranges (a search, grouping), cards do not travel: they would cross each
// other. They fade out, and the new layout is dealt in column by column (see rearrange).
//
// With "reduce motion" set, everything goes straight to where it is headed.
//
// The "native" feel lives here:
//  - springs for every node, interruptible at any moment (retargeting keeps velocity)
//  - momentum when a pan is released
//  - zoom eased toward a target and anchored to the pointer
//  - camera flights that any input cancels

import { CARD_W, META_H } from "./layout"
import { GpuPictures, type CardInfo } from "./gpu"
import type { Rect } from "./layout"

export type { Rect }

type Node = {
  el: HTMLElement
  x: number
  y: number
  vx: number
  vy: number
  placed: boolean
  asleep: boolean
  /** a failed card: an element, with the same outlines as the drawn ones */
  failed: boolean
  pic?: Picture | null
  /** GPU only: the element is not rendered (out of view, or too small to read) */
  hidden?: boolean
  /** GPU only: the element must stay even when small (it carries a match score, or a stand-in picture) */
  keep?: boolean
  /** GPU only: a picture the page already had, shown until the texture is ready */
  first?: HTMLImageElement | null
}

// A card's picture, owned by the surface. The card only declares where its image lives and
// which widths exist; the surface decides which width is on screen. (In a GPU renderer this
// is the texture and its mip level.)
type Picture = { host: HTMLElement; base: string; sizes: number[]; ratio: number; want: number; text: number; /** what the card says and shows, to notice a change */ key: string }

// GPU only. A larger picture is asked for when the one on screen still has this much to
// spare, so it is there before the difference could be seen.
const HEADROOM = 1.15
// Texture pixels per card pixel that a card's text can be drawn at. The steps are small
// and the margin is thin, so text is always drawn close to the size it was made for:
// that is what keeps it as crisp as text the browser draws itself.
const TEXT_SCALES = [1, 1.25, 1.6, 2, 2.5, 3.2, 4, 4.5]
const TEXT_HEADROOM = 1.1

const CULL_PER_FRAME = 6
/** How fast a camera flight closes on its target, per second. */
const FLY_RATE = 10
/** A rearrangement: how long the old layout takes to leave, each card to arrive, and the most
 * that separates the first column from the last. */
const DEAL_OUT_MS = 90
const DEAL_IN_MS = 200
const DEAL_STEP_MS = 40
const DEAL_SPREAD_MS = 240
/** Stepping with the arrow keys is repeated, so its pan gets there much sooner. */
export const STEP_RATE = 18
const INERTIA_DECAY = 4.4
// just under critical: settles fast with a hint of life. The desktop window is quicker, as its menus and panels are.
const [STIFFNESS, DAMPING] = "__native" in window ? [420, 34] : [210, 27]
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function ring(kind: "selected" | "hover") {
  const el = document.createElement("div")
  el.className = "cv-ring"
  el.dataset.kind = kind
  el.setAttribute("aria-hidden", "true")
  return el
}

export class Surface {
  cam = { x: 0, y: 0, z: 1 }
  /** The camera as drawn. Unless it is zooming or flying it moves by whole pixels, and cards at rest
   * sit on them: an edge between two pixels is drawn over both, which reads as a soft border. */
  view = { x: 0, y: 0, z: 1, snap: false }
  onCamera: (() => void) | null = null
  onBackgroundDoubleClick: ((sx: number, sy: number) => void) | null = null
  onNodeDoubleClick: ((id: string) => void) | null = null
  /** The surface finds the card under the pointer: a card may have no element there. */
  onNodeClick: ((id: string) => void) | null = null
  pointer: [number, number] | null = null
  /** The card under the pointer changed (null when none). */
  onHover: ((id: string | null) => void) | null = null
  /** Things a person does when they do not know how it works: scrolling to zoom, dragging a card. */
  onSignal: ((name: "plain-wheel" | "card-drag") => void) | null = null
  /** Called in the same frame the canvas is drawn, for what has to sit exactly on a card. */
  onFrame: (() => void) | null = null
  private hovered: string | null = null
  private pressed: string | null = null
  /** cards or the camera are travelling on their own: what passes under the pointer is not "hovered" */
  private moving = false
  /** the next setTargets is a rearrangement */
  private armed = false
  /** the layout waiting for the old one to fade out */
  private next: Map<string, Rect> | null = null
  /** where the camera goes while nothing is on screen */
  private held: { cx: number; cy: number; lz: number } | null = null
  private dealTimer = 0
  private dealtTimer = 0
  private leaving: Animation[] = []
  private selected: string | null = null
  private readonly selectedRing = ring("selected")
  private readonly hoverRing = ring("hover")
  private wheelGestures: number[] = []
  private lastWheel = 0
  /** counts the frames this surface worked in; the benchmarks use it to tell them from idle ones */
  frame = 0
  /** main-thread time of the last frame's work here */
  tickMs = 0

  private nodes = new Map<string, Node>()
  private targets = new Map<string, Rect>()
  private raf = 0
  private last = 0
  private fly: { cx: number; cy: number; lz: number; rate?: number } | null = null
  private readonly reduced = matchMedia("(prefers-reduced-motion: reduce)")
  private zoom: { target: number; sx: number; sy: number } | null = null
  private inertia: { vx: number; vy: number } | null = null
  private drag: { sx: number; sy: number; cx: number; cy: number; moved: boolean; id: number; lx: number; ly: number; lt: number; vx: number; vy: number } | null = null
  private lodTimer = 0
  private detailTimer = 0
  private detailAt = 0
  private shrinkTimer = 0
  private scaledAt = 0
  private cleanup: (() => void)[] = []
  private readonly gpu: GpuPictures
  // The viewport's size, kept here: asking the element mid-frame makes the browser lay out
  // everything that changed so far, and a frame at 180 per second has 5.5 ms in total.
  private vw = 0
  private vh = 0
  private cullMore = false
  private scaled: HTMLElement[] = []
  private cullWaiting = false

  readonly viewport: HTMLElement
  readonly world: HTMLElement

  constructor(viewport: HTMLElement, world: HTMLElement) {
    this.viewport = viewport
    this.world = world
    this.vw = viewport.clientWidth
    this.vh = viewport.clientHeight
    this.gpu = new GpuPictures(viewport, () => this.wake())
    this.gpu.onSettled = (id) => this.pictureSettled(id)
    viewport.classList.add("gpu")
    this.lineWidths()
    // under the elements and the controls, over the pictures
    viewport.insertBefore(this.selectedRing, world)
    viewport.insertBefore(this.hoverRing, world)
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      viewport.addEventListener(type, fn as EventListener, opts)
      this.cleanup.push(() => viewport.removeEventListener(type, fn as EventListener, opts))
    }
    const local = (e: MouseEvent): [number, number] => {
      const r = viewport.getBoundingClientRect()
      return [e.clientX - r.left, e.clientY - r.top]
    }
    const isUi = (e: Event) => !!(e.target as HTMLElement).closest?.("[data-ui]")

    on(
      "wheel",
      (e) => {
        if (isUi(e) && !(e.target as HTMLElement).closest(".card-add, .set-title-actions")) return
        e.preventDefault()
        this.fly = null
        this.inertia = null
        const [sx, sy] = local(e)
        if (e.ctrlKey || e.metaKey) {
          const from = this.zoom?.target ?? this.cam.z
          this.zoom = { target: clamp(from * Math.exp(-clamp(e.deltaY, -40, 40) * 0.012), 0.03, 3), sx, sy }
        } else {
          // three separate scrolls in a few seconds, with no Ctrl: someone looking for zoom
          const t = performance.now()
          if (t - this.lastWheel > 300) this.wheelGestures.push(t)
          this.lastWheel = t
          this.wheelGestures = this.wheelGestures.filter((g) => t - g < 8000)
          if (this.wheelGestures.length >= 3) this.onSignal?.("plain-wheel")
          this.cam.x -= e.shiftKey ? e.deltaY : e.deltaX
          this.cam.y -= e.shiftKey ? 0 : e.deltaY
          this.applyCam()
        }
        this.wake()
      },
      { passive: false }
    )

    on("pointerdown", (e) => {
      if (isUi(e) || (e.button !== 0 && e.button !== 1)) return
      const [sx, sy] = local(e)
      this.fly = null
      this.inertia = null
      this.drag = { sx, sy, cx: this.cam.x, cy: this.cam.y, moved: false, id: e.pointerId, lx: sx, ly: sy, lt: performance.now(), vx: 0, vy: 0 }
      if (e.button === 1) e.preventDefault()
      this.pressed = e.button === 0 ? this.hit(sx, sy) : null
      if (this.pressed) this.gpu.press(this.pressed, true)
      this.wake()
    })
    on("pointermove", (e) => {
      const [sx, sy] = local(e)
      this.pointer = [sx, sy]
      const d = this.drag
      if (!d) return void this.checkHover()
      const dx = sx - d.sx
      const dy = sy - d.sy
      if (!d.moved && Math.hypot(dx, dy) < 4) return
      if (!d.moved) {
        d.moved = true
        this.release() // a press that becomes a pan lets go of the card
        this.checkHover()
        if (this.hit(d.sx, d.sy)) this.onSignal?.("card-drag")
        // capturing also swallows the click, so a pan never selects the card under it
        viewport.setPointerCapture(d.id)
        viewport.classList.add("panning")
      }
      const now = performance.now()
      const dt = Math.max(1, now - d.lt) / 1000
      d.vx = 0.7 * ((sx - d.lx) / dt) + 0.3 * d.vx
      d.vy = 0.7 * ((sy - d.ly) / dt) + 0.3 * d.vy
      d.lx = sx
      d.ly = sy
      d.lt = now
      this.cam.x = d.cx + dx
      this.cam.y = d.cy + dy
      this.applyCam()
    })
    const end = (e: PointerEvent) => {
      this.release()
      // after the drag is over, whatever rests under the pointer is hovered again
      queueMicrotask(() => this.checkHover())
      const d = this.drag
      this.drag = null
      viewport.classList.remove("panning")
      if (d && !d.moved && e.type === "pointerup" && e.button === 0) {
        // a card may have no element under the pointer here, so the surface finds it
        const id = this.hit(d.sx, d.sy)
        if (id) this.onNodeClick?.(id)
      }
      if (!d?.moved) return
      if (performance.now() - d.lt < 60 && Math.hypot(d.vx, d.vy) > 120 && !this.reduced.matches) {
        this.inertia = { vx: d.vx, vy: d.vy }
        this.wake()
      }
    }
    on("pointerup", end)
    on("pointercancel", end)
    on("pointerleave", () => {
      this.pointer = null
      this.checkHover()
    })

    on("dblclick", (e) => {
      if (isUi(e)) return
      const id = this.hit(...local(e))
      if (id) this.onNodeDoubleClick?.(id)
      else this.onBackgroundDoubleClick?.(...local(e))
    })

    const ro = new ResizeObserver(() => {
      this.vw = viewport.clientWidth
      this.vh = viewport.clientHeight
      this.gpu.resize(this.vw, this.vh)
      this.applyCam()
      // Resizing a WebGL canvas clears it. Drawing here, before the browser paints this
      // frame, keeps it from showing blank for one frame when the details open or close.
      this.onFrame?.()
      this.gpu.render(performance.now())
    })
    ro.observe(viewport)
    this.cleanup.push(() => ro.disconnect())
    this.applyCam()
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    clearTimeout(this.lodTimer)
    clearTimeout(this.detailTimer)
    clearTimeout(this.shrinkTimer)
    clearTimeout(this.dealTimer)
    clearTimeout(this.dealtTimer)
    this.viewport.removeAttribute("data-dealing")
    this.cleanup.forEach((fn) => fn())
    this.gpu.destroy()
    this.selectedRing.remove()
    this.hoverRing.remove()
    this.viewport.classList.remove("gpu")
  }

  // ---------- nodes ----------

  attach(id: string, el: HTMLElement) {
    const prev = this.nodes.get(id)
    if (prev?.el === el) return
    if (prev) this.forget(id)
    const n: Node = { el, x: 0, y: 0, vx: 0, vy: 0, placed: false, asleep: false, failed: !!el.querySelector(".hatch") }
    this.nodes.set(id, n)
    this.pictureOf(id, n)
    if (n.pic && !n.keep) {
      n.hidden = true
      el.style.display = "none"
    }
    const t = this.targets.get(id)
    if (t) this.place(id)
  }

  detach(id: string, el: HTMLElement) {
    if (this.nodes.get(id)?.el === el) this.forget(id)
  }

  private forget(id: string) {
    this.nodes.delete(id)
    this.gpu.remove(id)
  }

  /** Make the surface's nodes match this set of elements (called after every React commit). */
  sync(els: Map<string, HTMLElement>) {
    for (const [id, n] of this.nodes) {
      if (els.get(id) === n.el) continue
      if (!els.has(id)) this.gpu.leave(id)
      this.forget(id)
    }
    for (const [id, el] of els) this.attach(id, el)
    for (const [id, n] of this.nodes) this.refresh(id, n)
    // found once per React commit: looking for them on every zoom frame cost a tenth of the frame
    this.scaled = Array.from(this.world.querySelectorAll<HTMLElement>(".cv-label > div, .card-score"))
    // a card that is an element draws its own lines, which must not grow with the zoom
    for (const n of this.nodes.values()) if (!n.pic) this.scaled.push(n.el)
    this.counterScale()
    for (const [id, n] of this.nodes) {
      if (!n.pic) continue
      n.keep = !!n.first || !!n.el.querySelector(".card-score")
      // the card stays mounted when its site gains or loses a page: only the badge is redrawn
      this.gpu.setBadge(id, n.el.querySelector(".card-pages")?.textContent ?? "")
    }
    this.cull()
    // after the caller has placed the camera, so new cards ask for the right size straight away
    clearTimeout(this.detailTimer)
    this.detailTimer = window.setTimeout(() => this.updateDetail(), 0)
  }

  positionOf(id: string) {
    const n = this.nodes.get(id)
    return n?.placed ? { x: n.x, y: n.y } : null
  }

  targetOf(id: string) {
    return this.targets.get(id) ?? null
  }

  private place(id: string) {
    const n = this.nodes.get(id)
    const t = this.targets.get(id)
    if (!n || !t || n.placed) return
    n.x = t.x
    n.y = t.y
    n.placed = true
    n.asleep = false
    this.move(n)
    this.gpu.place(id, n.x, n.y, t.w, false)
  }

  // An element is only live content here: a layer each made every appearing card cost about
  // 1.5 ms, so they share the world's layer instead.
  private move(n: Node) {
    const px = this.view.z * (window.devicePixelRatio || 1)
    const on = (v: number) => (this.view.snap && n.asleep ? Math.round(v * px) / px : v)
    n.el.style.transform = `translate(${on(n.x)}px, ${on(n.y)}px)`
    if (n.failed) n.el.style.width = `${on(n.x + CARD_W) - on(n.x)}px`
  }

  /** The card that is selected. */
  select(id: string | null) {
    this.selected = id
    this.wake()
  }

  /** Where a card's picture is on screen right now: everything drawn over a card is placed from this. */
  frameOf(id: string) {
    const n = this.nodes.get(id)
    const t = this.targets.get(id)
    if (!t) return null
    const { x: cx, y: cy, z, snap } = this.view
    const at = n?.placed ? n : t
    const k = this.gpu.has(id) ? this.gpu.scaleOf(id) : 1
    const h = n?.pic ? t.w * n.pic.ratio : t.h - META_H
    const dpr = window.devicePixelRatio || 1
    const on = (v: number) => (snap && n?.asleep && k === 1 ? Math.round(v * z * dpr) / dpr : v * z)
    const left = on(at.x + (t.w * (1 - k)) / 2)
    const top = on(at.y + (h * (1 - k)) / 2)
    return { x: cx + left, y: cy + top, w: on(at.x + (t.w * (1 + k)) / 2) - left, h: on(at.y + (h * (1 + k)) / 2) - top, r: 8 * z * k }
  }

  // The outlines of the selected card and the one under the pointer. They are elements because
  // they are drawn over the elements of a card too. The line starts one pixel inside the picture:
  // two smooth corners that only touch let what is behind them through.
  private outline(el: HTMLElement, id: string | null) {
    const n = id ? this.nodes.get(id) : undefined
    const on = !!n?.placed && !this.next && (n.pic ? this.gpu.has(id!) : n.failed)
    el.toggleAttribute("data-on", on)
    const f = on ? this.frameOf(id!) : null
    if (!f) return
    const px = 1 / (window.devicePixelRatio || 1)
    el.style.transform = `translate(${f.x + px}px, ${f.y + px}px)`
    el.style.width = `${f.w - 2 * px}px`
    el.style.height = `${f.h - 2 * px}px`
    el.style.borderRadius = `${Math.max(0, f.r - px)}px`
  }

  // Lines are a whole number of the screen's pixels: at 150%, 1 px would be one and a half.
  private lineWidths() {
    const dpr = window.devicePixelRatio || 1
    const px = (v: number) => `${Math.max(1, Math.round(v * dpr)) / dpr}px`
    this.viewport.style.setProperty("--dpr", String(dpr))
    this.viewport.style.setProperty("--px", px(0.75))
    this.viewport.style.setProperty("--line-hover", px(1.3))
    this.viewport.style.setProperty("--line-selected", px(2))
  }

  private outlines() {
    this.outline(this.selectedRing, this.selected)
    // a selected card has its ring already
    this.outline(this.hoverRing, this.hovered === this.selected ? null : this.hovered)
  }

  private release() {
    if (this.pressed) this.gpu.press(this.pressed, false)
    this.pressed = null
  }

  private checkHover() {
    // mid-zoom the pointer crosses gaps and neighbours: what was hovered stays, so nothing on it blinks
    if (this.zoom) return
    const id = this.pointer && !this.drag?.moved && !this.moving ? this.hit(this.pointer[0], this.pointer[1]) : null
    if (id === this.hovered) return
    this.hovered = id
    this.viewport.toggleAttribute("data-over", !!id)
    this.outlines()
    this.onHover?.(id)
  }

  /** The card under a point of the viewport, from where the cards are right now. */
  hit(sx: number, sy: number) {
    const p = this.toWorld(sx, sy)
    for (const [id, n] of this.nodes) {
      const t = this.targets.get(id)
      if (!t || !n.placed || id.startsWith("label:")) continue
      if (p.x >= n.x && p.y >= n.y && p.x <= n.x + t.w && p.y <= n.y + t.h) return id
    }
    return null
  }

  /** Call before a change that moves much of the view at once: the next layout is dealt in. */
  rearrange() {
    this.armed = !this.reduced.matches
  }

  setTargets(targets: Map<string, Rect>) {
    // still fading out: the newest layout is the one that will arrive
    if (this.next) return void (this.next = targets)
    if (this.armed) {
      this.armed = false
      const moves = [...this.nodes].some(([id, n]) => {
        const t = targets.get(id)
        return !t ? false : !n.placed || Math.abs(t.x - n.x) > 2 || Math.abs(t.y - n.y) > 2
      })
      if (moves) return this.dealOut(targets)
      this.fly = this.held ?? this.fly
      this.held = null
    }
    this.apply(targets)
  }

  private dealOut(targets: Map<string, Rect>) {
    this.next = targets
    // what is drawn over the cards waits until they have arrived
    this.viewport.toggleAttribute("data-dealing", true)
    clearTimeout(this.dealtTimer)
    this.fly = this.zoom = this.inertia = null
    clearTimeout(this.dealTimer)
    this.leaving.forEach((a) => a.cancel())
    this.leaving = []
    for (const [id, n] of this.nodes) {
      // an element not placed yet would show in the corner of the world
      if (!n.placed) n.el.style.visibility = "hidden"
      else if (this.gpu.has(id)) this.gpu.fade(id, DEAL_OUT_MS)
      else this.leaving.push(n.el.animate([{ opacity: 0 }], { duration: DEAL_OUT_MS, fill: "forwards" }))
    }
    this.dealTimer = window.setTimeout(() => this.dealIn(), DEAL_OUT_MS + 10)
    this.wake()
  }

  private dealIn() {
    this.dealtTimer = window.setTimeout(() => this.viewport.removeAttribute("data-dealing"), DEAL_IN_MS + DEAL_SPREAD_MS)
    const targets = this.next!
    this.next = null
    for (const [id, n] of this.nodes) {
      const t = targets.get(id)
      n.el.style.visibility = ""
      if (!t || !n.placed) continue
      Object.assign(n, { x: t.x, y: t.y, vx: 0, vy: 0, asleep: true })
      this.move(n)
      this.gpu.place(id, t.x, t.y, t.w, true)
    }
    this.apply(targets)
    const f = this.held
    this.held = null
    if (f) {
      this.cam.z = Math.exp(f.lz)
      this.cam.x = this.vw / 2 - f.cx * this.cam.z
      this.cam.y = this.vh / 2 - f.cy * this.cam.z
      this.applyCam()
    }
    this.leaving.forEach((a) => a.cancel())
    this.leaving = []
    // columns are counted among what is on screen, so no time is spent on cards out of view
    const seen = [...targets.values()].filter((t) => (t.x + t.w) * this.cam.z + this.cam.x > 0 && t.x * this.cam.z + this.cam.x < this.vw)
    const columns = [...new Set(seen.map((t) => Math.round(t.x)))].sort((a, b) => a - b)
    const step = Math.min(DEAL_STEP_MS, DEAL_SPREAD_MS / Math.max(1, columns.length - 1))
    for (const [id, n] of this.nodes) {
      const t = targets.get(id)
      if (!t) continue
      // headings lead; each column follows the one before it
      const delay = id.startsWith("label:") ? 0 : Math.max(0, columns.indexOf(Math.round(t.x))) * step
      if (this.gpu.has(id)) this.gpu.enter(id, DEAL_IN_MS, delay)
      else n.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DEAL_IN_MS, delay, easing: "ease-out", fill: "backwards" })
    }
    this.wake()
  }

  private apply(targets: Map<string, Rect>) {
    this.targets = targets
    for (const [id, n] of this.nodes) {
      const t = targets.get(id)
      if (!t) continue
      if (!n.placed) this.place(id)
      if (Math.abs(t.x - n.x) > 0.3 || Math.abs(t.y - n.y) > 0.3) n.asleep = false
    }
    this.cull()
    this.wake()
  }

  // ---------- camera ----------

  toWorld(sx: number, sy: number) {
    return { x: (sx - this.cam.x) / this.cam.z, y: (sy - this.cam.y) / this.cam.z }
  }

  centerWorld() {
    return this.toWorld(this.vw / 2, this.vh / 2)
  }

  private frameFor(rect: Rect, maxZ: number) {
    const vw = this.vw
    const vh = this.vh
    const z = clamp(Math.min(maxZ, (vw - 140) / rect.w, (vh - 230) / rect.h), 0.03, 3)
    // the search bar sits over the top of the canvas, so frame slightly low
    return { cx: rect.x + rect.w / 2, cy: rect.y + rect.h / 2 - 22 / z, lz: Math.log(z) }
  }

  flyTo(rect: Rect, maxZ = 1) {
    this.inertia = null
    this.zoom = null
    const to = this.frameFor(rect, maxZ)
    if (this.armed || this.next) return void (this.held = to)
    this.fly = to
    this.showArriving()
    this.wake()
  }

  // Elements are not shown or hidden while the camera flies (see cull), so what will be in view
  // where it lands is shown before it leaves: a heading must not turn up after its cards.
  private showArriving() {
    const f = this.fly
    if (!f) return
    const z = Math.exp(f.lz)
    for (const [id, n] of this.nodes) {
      const t = this.targets.get(id)
      if (!n.hidden || !t || !n.placed || (n.pic && !n.keep)) continue
      if (Math.abs(t.x + t.w / 2 - f.cx) * z > this.vw / 2 + t.w * z || Math.abs(t.y + t.h / 2 - f.cy) * z > this.vh / 2 + t.h * z) continue
      n.hidden = false
      n.el.style.display = ""
      this.move(n)
    }
  }

  jumpTo(rect: Rect, maxZ = 1) {
    const f = this.frameFor(rect, maxZ)
    this.cam.z = Math.exp(f.lz)
    this.cam.x = this.vw / 2 - f.cx * this.cam.z
    this.cam.y = this.vh / 2 - f.cy * this.cam.z
    this.fly = null
    this.applyCam()
  }

  snapshot() {
    const c = this.centerWorld()
    return { cx: c.x, cy: c.y, lz: Math.log(this.cam.z) }
  }

  restore(s: { cx: number; cy: number; lz: number }) {
    this.inertia = null
    this.zoom = null
    if (this.armed || this.next) return void (this.held = s)
    this.fly = s
    this.showArriving()
    this.wake()
  }

  zoomBy(factor: number) {
    this.fly = null
    this.zoom = { target: clamp((this.zoom?.target ?? this.cam.z) * factor, 0.03, 3), sx: this.vw / 2, sy: this.vh / 2 }
    this.wake()
  }

  /** Pan just enough to bring a node into view. Returns false if it already was. */
  reveal(id: string, rate?: number) {
    const t = this.targets.get(id)
    if (!t) return false
    const mx = (t.x + t.w / 2) * this.cam.z + this.cam.x
    const my = (t.y + t.h / 2) * this.cam.z + this.cam.y
    if (mx > 70 && my > 90 && mx < this.vw - 70 && my < this.vh - 70) return false
    this.inertia = null
    this.fly = { cx: t.x + t.w / 2, cy: t.y + t.h / 2, lz: Math.log(this.cam.z), ...(rate ? { rate } : {}) }
    this.wake()
    return true
  }

  // Group labels and match scores stay readable when zoomed out. The zoom is handed only to
  // them: as an inherited variable on the viewport it restyled every card on every zoom frame.
  private counterScale() {
    const z = String(this.cam.z)
    this.scaledAt = this.cam.z
    this.viewport.dataset.z = z
    for (const el of this.scaled) el.style.setProperty("--z", z)
  }

  private applyCam() {
    const snap = !this.zoom && !this.fly
    const dpr = window.devicePixelRatio || 1
    const on = (v: number) => (snap ? Math.round(v * dpr) / dpr : v)
    const { z } = this.cam
    const x = on(this.cam.x)
    const y = on(this.cam.y)
    const again = snap !== this.view.snap || (snap && z !== this.view.z)
    this.view = { x, y, z, snap }
    if (again) for (const n of this.nodes.values()) if (!n.hidden && n.placed) this.move(n)
    this.world.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${z})`
    if (z !== this.scaledAt) this.counterScale()
    this.gpu.camera(x, y, z, snap)
    this.cull()
    this.wake()
    this.checkHover()
    // in the same frame as the pictures, or the outline trails them
    this.outlines()
    this.onCamera?.()
    // While the camera moves the world is one GPU layer (cheap to move, but drawn at a fixed
    // scale). When it rests the hint is dropped so the browser redraws everything sharp.
    this.viewport.classList.add("moving")
    clearTimeout(this.lodTimer)
    this.lodTimer = window.setTimeout(() => {
      this.viewport.classList.remove("moving")
      this.updateDetail()
    }, 160)
    // Memory is given back only after the camera has been still for a while: a pause in the
    // middle of a zoom should not throw away pictures the next second will want again.
    clearTimeout(this.shrinkTimer)
    this.shrinkTimer = window.setTimeout(() => this.updateDetail(true), 1200)
    // a long pan should not wait for the camera to rest before the cards it reaches sharpen.
    // On the GPU a new width costs nothing to show, so it follows the camera closely, zooms included.
    const since = performance.now() - this.detailAt
    if (since > 90) this.updateDetail()
  }

  // ---------- elements, when the pictures are on the GPU ----------

  // A captured card is drawn whole on the canvas (picture, title, flag), so its element is
  // not rendered at all. Elements remain for what the canvas does not draw: cards being
  // captured, failed cards, added images and videos, labels, and a card that carries a
  // match score or a stand-in picture. Those exist only near the view.
  //
  // Elements are the one thing here the browser still draws, and drawing text at a new size
  // is slow (a first appearance measured 40 to 140 ms). So they never change while the zoom
  // is changing. During a pan they come a few per frame, nearest the pointer first; at rest,
  // all at once, where a long frame cannot be seen.
  private cull() {
    if (this.zoom || this.fly) {
      this.cullWaiting = true
      this.cullMore = false
      return
    }
    this.cullWaiting = false
    const z = this.cam.z
    const vw = this.vw
    const vh = this.vh
    const readable = z >= 0.5
    this.viewport.classList.toggle("far", !readable)
    const perFrame = this.drag || this.inertia ? CULL_PER_FRAME : Infinity
    const m = 240
    const [px, py] = this.pointer ?? [vw / 2, vh / 2]
    const show: { n: Node; d: number }[] = []
    let hides = 0
    this.cullMore = false
    for (const [id, n] of this.nodes) {
      const t = this.targets.get(id)
      if (!t || !n.placed) continue
      let want = !n.pic || !!n.keep
      if (want) {
        const seen = (x: number, y: number) => x * z + this.cam.x < vw + m && y * z + this.cam.y < vh + m && (x + t.w) * z + this.cam.x > -m && (y + t.h) * z + this.cam.y > -m
        want = seen(n.x, n.y) || seen(t.x, t.y)
      }
      if (want === !n.hidden) continue
      if (want) show.push({ n, d: Math.hypot((n.x + t.w / 2) * z + this.cam.x - px, (n.y + t.h / 2) * z + this.cam.y - py) })
      else if (hides++ < perFrame * 2) {
        n.hidden = true
        n.el.style.display = "none"
      } else this.cullMore = true
    }
    if (show.length > perFrame) {
      show.sort((a, b) => a.d - b.d)
      show.length = perFrame
      this.cullMore = true
    }
    for (const { n } of show) {
      n.hidden = false
      n.el.style.display = ""
      this.move(n)
    }
    if (this.cullMore) this.wake()
  }

  private pictureSettled(id: string) {
    const n = this.nodes.get(id)
    if (!n?.first || !n.pic || !this.gpu || this.gpu.shown(id) !== n.pic.want || !n.pic.want) return
    n.first.remove()
    n.first = null
    n.keep = !!n.el.querySelector(".card-score")
    this.cull()
  }

  // ---------- pictures ----------

  private pictureOf(id: string, n: Node) {
    if (n.pic !== undefined) return n.pic
    const host = n.el.querySelector<HTMLElement>("[data-base]")
    if (!host) return (n.pic = null)
    const { info, key } = this.read(n, host)
    const pic: Picture = { host, base: info.base, sizes: info.sizes, ratio: info.ratio, want: 0, text: 0, key }
    // a picture the page already holds (the capture that just finished here): no empty moment
    const first = host.dataset.first ? this.newImage(host.dataset.first) : null
    if (first) host.append(first)
    this.gpu.add(id, info)
    n.first = first
    n.keep = !!first
    return (n.pic = pic)
  }

  // The card's words are read from its element and drawn on the canvas; the element is not shown.
  private read(n: Node, host: HTMLElement) {
    const words = (sel: string) => n.el.querySelector(sel)?.textContent ?? ""
    const info: CardInfo = { base: host.dataset.base!, sizes: host.dataset.sizes!.split(",").map(Number), ratio: Number(host.dataset.ratio) || 1, title: words(".card-title"), sub: words(".card-sub"), flag: words(".card-flag"), badge: words(".card-pages") }
    return { info, key: JSON.stringify([info.base, info.ratio, info.title, info.sub, info.flag]) }
  }

  // A search can change what a card shows (the part it found, the date of an older version).
  private refresh(id: string, n: Node) {
    const pic = n.pic
    if (!pic) return
    const { info, key } = this.read(n, pic.host)
    if (key === pic.key) return
    if (info.base !== pic.base) {
      n.first?.remove()
      n.first = null
    }
    n.pic = { host: pic.host, base: info.base, sizes: info.sizes, ratio: info.ratio, want: 0, text: 0, key }
    this.gpu.update(id, info)
  }

  private newImage(src: string) {
    const img = new Image()
    img.alt = ""
    img.decoding = "sync"
    img.src = src
    return img
  }

  // Each card shows the smallest stored width that still covers its pixels on screen. Cards
  // out of view keep what they have, capped small, so memory follows the view and not the
  // library.
  // GPU: the width of each card's picture and the size of its text.
  //
  // The aim is that a change of zoom never shows as a change of quality. Three things do it:
  // a picture is replaced while it still has pixels to spare (HEADROOM); it is asked for
  // where the camera is going, not where it is; and nothing is made smaller while the camera
  // moves or has only just stopped (`shrink` is true once it has been still for a while).
  private updateDetail(shrink = false) {
    this.detailAt = performance.now()
    const gpu = this.gpu
    const z = this.cam.z
    const vw = this.vw
    const vh = this.vh
    const dpr = window.devicePixelRatio || 1
    // where the camera will be when the motion in progress arrives
    let cx = this.cam.x
    let cy = this.cam.y
    let zt = z
    if (this.zoom) {
      zt = this.zoom.target
      cx = this.zoom.sx - (this.zoom.sx - cx) * (zt / z)
      cy = this.zoom.sy - (this.zoom.sy - cy) * (zt / z)
    } else if (this.fly) {
      zt = Math.exp(this.fly.lz)
      cx = vw / 2 - this.fly.cx * zt
      cy = vh / 2 - this.fly.cy * zt
    } else if (this.inertia) {
      // a fling coasts to a stop this far on (its speed decays at INERTIA_DECAY per second)
      cx += this.inertia.vx / INERTIA_DECAY
      cy += this.inertia.vy / INERTIA_DECAY
    }
    const arrives = zt !== z || cx !== this.cam.x || cy !== this.cam.y
    const [px, py] = this.pointer ?? [vw / 2, vh / 2]
    const inside = (t: Rect, x: number, y: number, k: number, m: number) => t.x * k + x < vw * (1 + m) && t.y * k + y < vh * (1 + m) && (t.x + t.w) * k + x > -vw * m && (t.y + t.h) * k + y > -vh * m
    const jobs: { id: string; pic: Picture; size: number; text: number; d: number }[] = []
    for (const [id, n] of this.nodes) {
      const t = this.targets.get(id)
      if (!t) continue
      const pic = this.pictureOf(id, n)
      if (!pic) continue
      const now = inside(t, this.cam.x, this.cam.y, z, 0.5)
      const then = arrives ? inside(t, cx, cy, zt, 0.25) : now
      let size = pic.want || pic.sizes[0]
      let text = pic.text
      if (then) {
        // Sizes are for where the camera is going, in or out: on the way in that is ahead of
        // what is on screen (the camera eases toward it), and on the way out it keeps cards
        // that only pass through the view from loading pictures and text they will not need.
        // Not further ahead than that: every pixel asked for costs the GPU time to take in.
        const need = t.w * zt * dpr * HEADROOM
        const ideal = pic.sizes.find((s) => s >= need) ?? pic.sizes[pic.sizes.length - 1]
        if (ideal > size || shrink) size = ideal
        // text fades out below about half size, so there is none to draw under that
        const words = zt >= 0.38 ? (TEXT_SCALES.find((s) => s >= zt * dpr * TEXT_HEADROOM) ?? TEXT_SCALES[TEXT_SCALES.length - 1]) : 0
        if (words > text || shrink) text = words
      } else if (!now) {
        size = pic.sizes[0]
        text = 0
      }
      // in view now but not where the camera is going: left as it is
      if (size === pic.want && text === pic.text) continue
      jobs.push({ id, pic, size, text, d: Math.hypot((t.x + t.w / 2) * z + this.cam.x - px, (t.y + t.h / 2) * z + this.cam.y - py) })
    }
    // nearest the pointer first, so what arrives first is what is being looked at
    jobs.sort((a, b) => a.d - b.d)
    for (const { id, pic, size, text } of jobs) {
      pic.want = size
      pic.text = text
      gpu.want(id, size)
      gpu.text(id, text)
    }
  }

  /** For the benchmarks and for inspection. Nothing in the app reads it. */
  stats() {
    const z = this.cam.z
    const vw = this.vw
    const vh = this.vh
    const sizes = new Set<number>()
    let inView = 0
    let pending = 0
    let blank = 0
    let area = 0
    for (const [id, n] of this.nodes) {
      const t = this.targets.get(id)
      if (!t || !n.pic || !n.placed) continue
      const shown = this.gpu.shown(id)
      const x0 = Math.max(0, n.x * z + this.cam.x)
      const y0 = Math.max(0, n.y * z + this.cam.y)
      const x1 = Math.min(vw, (n.x + t.w) * z + this.cam.x)
      const y1 = Math.min(vh, (n.y + t.w * n.pic.ratio) * z + this.cam.y)
      if (x1 <= x0 || y1 <= y0) continue
      inView++
      area += (x1 - x0) * (y1 - y0)
      sizes.add(shown)
      if (shown !== n.pic.want) pending++
      if (!this.gpu.hasPicture(id) && !n.first) blank++
    }
    return { renderer: "gpu", zoom: z, cards: this.nodes.size, inView, pending, blank, cover: area / Math.max(1, vw * vh), sizes: [...sizes].sort((a, b) => a - b), pictureMB: Math.round(this.gpu.textureBytes / 1048576), elements: this.world.querySelectorAll("[data-node]:not([style*='display: none'])").length }
  }

  // ---------- loop ----------

  private wake() {
    if (this.raf) return
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    this.frame++
    const tickStart = performance.now()
    const dt = Math.min(1 / 30, (now - this.last) / 1000) || 1 / 60
    this.last = now
    let active = false
    let camMoved = false
    const vw = this.vw
    const vh = this.vh
    const still = this.reduced.matches

    if (this.zoom) {
      const { target, sx, sy } = this.zoom
      const z2 = still || Math.abs(target - this.cam.z) < 0.0008 * target ? target : this.cam.z + (target - this.cam.z) * (1 - Math.exp(-dt * 18))
      this.cam.x = sx - (sx - this.cam.x) * (z2 / this.cam.z)
      this.cam.y = sy - (sy - this.cam.y) * (z2 / this.cam.z)
      this.cam.z = z2
      if (z2 === target) this.zoom = null
      active = camMoved = true
    }
    if (this.inertia) {
      const i = this.inertia
      this.cam.x += i.vx * dt
      this.cam.y += i.vy * dt
      const decay = Math.exp(-dt * INERTIA_DECAY)
      i.vx *= decay
      i.vy *= decay
      if (Math.hypot(i.vx, i.vy) < 10) this.inertia = null
      active = camMoved = true
    }
    if (this.fly) {
      const f = this.fly
      const z = this.cam.z
      let cx = (vw / 2 - this.cam.x) / z
      let cy = (vh / 2 - this.cam.y) / z
      let lz = Math.log(z)
      const a = still ? 1 : 1 - Math.exp(-dt * (f.rate ?? FLY_RATE))
      cx += (f.cx - cx) * a
      cy += (f.cy - cy) * a
      lz += (f.lz - lz) * a
      if (Math.hypot(f.cx - cx, f.cy - cy) * z < 0.4 && Math.abs(f.lz - lz) < 0.002) {
        cx = f.cx
        cy = f.cy
        lz = f.lz
        this.fly = null
      }
      this.cam.z = Math.exp(lz)
      this.cam.x = vw / 2 - cx * this.cam.z
      this.cam.y = vh / 2 - cy * this.cam.z
      active = camMoved = true
    }
    // a flight that was cut short still has to come to rest on whole pixels
    if (camMoved || this.view.snap !== (!this.zoom && !this.fly)) this.applyCam()

    let travelling = false
    for (const [id, n] of this.nodes) {
      if (n.asleep || !n.placed) continue
      const t = this.targets.get(id)
      if (!t) continue
      const dx = t.x - n.x
      const dy = t.y - n.y
      n.vx += (STIFFNESS * dx - DAMPING * n.vx) * dt
      n.vy += (STIFFNESS * dy - DAMPING * n.vy) * dt
      n.x += n.vx * dt
      n.y += n.vy * dt
      if (still || (Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25 && Math.abs(n.vx) < 4 && Math.abs(n.vy) < 4)) {
        n.x = t.x
        n.y = t.y
        n.vx = n.vy = 0
        n.asleep = true
      } else active = travelling = true
      if (!n.hidden) this.move(n)
      this.gpu.place(id, n.x, n.y, t.w, n.asleep)
    }

    if (this.cullMore || (this.cullWaiting && !this.zoom && !this.fly)) {
      this.cull()
      if (this.cullMore) active = true
    }
    // the canvas is drawn in the same frame as the elements above it, so the two never drift
    this.onFrame?.()
    if (this.gpu.render(now)) active = true
    this.moving = travelling || !!this.fly || !!this.inertia || !!this.next
    this.checkHover()
    this.outlines()

    this.tickMs = performance.now() - tickStart
    this.raf = active ? requestAnimationFrame(this.tick) : 0
  }
}
