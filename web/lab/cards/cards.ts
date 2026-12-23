// THROWAWAY prototype: hover, press, enter and delete on the real app. Nothing in src/ knows
// about it: the renderer is patched here, from outside, through window.__surface.
// Second round: finer highlights, gentler presses, and buttons that replay the other actions.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Graphics } from "pixi.js"

import "../../src/main"
import { replayCapture } from "./capture"
import "./cards.css"

const GROUPS = {
  hover: ["Hover highlight", [["off", "Now"], ["edge", "White edge"], ["tile", "Tile"], ["dim", "Dim others"]]],
  press: ["Press depth", [["off", "Now"], ["0.99", "0.99"], ["0.985", "0.985"], ["0.98", "0.98"]]],
  enter: ["New card", [["off", "Now"], ["rise", "Fade + grow"], ["fade", "Fade"]]],
  leave: ["Deleted card", [["off", "Now"], ["fade", "Fade"], ["shrink", "Fade + shrink"]]],
} as const
type Key = keyof typeof GROUPS

const params = new URLSearchParams(location.search)
const choice = {} as Record<Key, string>
const root = document.documentElement
const still = matchMedia("(prefers-reduced-motion: reduce)")

// ---------- picker (H hides it) ----------

const panel = document.createElement("nav")
panel.className = "lab"
panel.setAttribute("data-ui", "")
for (const [key, [name, options]] of Object.entries(GROUPS) as [Key, (typeof GROUPS)[Key]][]) {
  const asked = params.get(key)
  choice[key] = options.some(([v]) => v === asked) ? asked! : options[1][0]
  root.dataset[key] = choice[key]
  const group = document.createElement("div")
  group.innerHTML = `<span>${name}</span><div></div>`
  for (const [value, label] of options) {
    const b = document.createElement("button")
    b.textContent = label
    b.setAttribute("aria-pressed", String(choice[key] === value))
    b.onclick = () => {
      queueMicrotask(() => restyle())
      choice[key] = root.dataset[key] = value
      group.querySelectorAll("button").forEach((o) => o.setAttribute("aria-pressed", String(o === b)))
      params.set(key, value)
      history.replaceState(null, "", `?${params}`)
    }
    group.lastElementChild!.append(b)
  }
  panel.append(group)
}
document.body.append(panel)
addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() === "h" && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName ?? "")) panel.hidden = !panel.hidden
})

// ---------- tweens ----------

// strong ease-out; retargets from the current value, so it can be interrupted
const out = (t: number) => 1 - Math.pow(1 - t, 4)
type Tween = { from: number; to: number; start: number; ms: number }
let slow = 1
const tween = (from: number, to: number, ms: number): Tween => ({ from, to, ms: still.matches ? 0 : ms * slow, start: performance.now() })
const value = (t: Tween | undefined, rest: number) => (!t ? rest : t.from + (t.to - t.from) * out(t.ms ? Math.min(1, (performance.now() - t.start) / t.ms) : 1))
const running = (t: Tween | undefined) => !!t && performance.now() - t.start < t.ms

type Fx = { hover?: Tween; press?: Tween; scale?: Tween; alpha?: Tween }

function patch(surface: any) {
  const gpu = surface.gpu
  const fx = new Map<string, Fx>()
  const lines = new Map<string, Graphics>()
  let hovered: string | null = null
  let pressed: string | null = null
  let downAt = [0, 0]
  let looping = false

  const of = (id: string) => fx.get(id) ?? fx.set(id, {}).get(id)!

  /** Puts a card where the surface has it, then applies the effects on top. */
  const apply = (id: string) => {
    const c = gpu.cards.get(id)
    const n = surface.nodes.get(id)
    if (!c || !n?.placed) return
    const f = fx.get(id) ?? {}
    const k = value(f.press, 1) * value(f.scale, 1)
    const h = value(f.hover, 0)
    const x = n.x + (c.w * (1 - k)) / 2
    const y = n.y + (c.w * c.ratio * (1 - k)) / 2
    for (const box of [c.box, c.tbox]) {
      if (!box) continue
      box.scale.set(k)
      box.position.set(x, y)
      box.alpha = value(f.alpha, 1)
    }
    const selected = gpu.selected === id
    let line = lines.get(id)
    if (h <= 0 || selected || (choice.hover !== "edge" && choice.hover !== "tile")) return void (line && (line.visible = false))
    if (!line) {
      lines.set(id, (line = new Graphics()))
      // the tile sits behind the card, the edge over it
      if (choice.hover === "tile") gpu.world.addChildAt(line, 0)
      else gpu.world.addChild(line)
    }
    line.clear()
    if (choice.hover === "tile") {
      // picture and title together: the whole card
      const pad = 8
      line.roundRect(x - pad, y - pad, c.w * k + pad * 2, (c.w * c.ratio + 46) * k + pad * 2, 8 + pad).fill({ color: 0xffffff, alpha: 0.11 * h })
    } else {
      // exactly where the blue selection ring goes, so the two never disagree
      const w = Math.max(2, 1.5 / surface.cam.z)
      line.roundRect(x - w / 2, y - w / 2, c.w * k + w, c.w * c.ratio * k + w, 8 * k + w / 2).stroke({ width: w, color: 0xffffff, alpha: 0.6 * h })
    }
    line.visible = true
  }

  /** How far every other card steps back while one is under the pointer. */
  let dimmed: Tween | undefined
  const dim = () => {
    const d = value(dimmed, 0)
    for (const [id, c] of gpu.cards) {
      if (id.startsWith("ghost:")) continue
      const a = value(fx.get(id)?.alpha, 1) * (id === hovered || id === gpu.selected ? 1 : 1 - 0.5 * d)
      c.box.alpha = a
      if (c.tbox) c.tbox.alpha = a
    }
  }

  const frame = () => {
    let busy = false
    for (const [id, f] of fx) {
      apply(id)
      if (running(f.hover) || running(f.press) || running(f.scale) || running(f.alpha)) busy = true
    }
    dim()
    if (running(dimmed)) busy = true
    gpu.dirty = true
    surface.wake()
    looping = busy
    if (busy) requestAnimationFrame(frame)
  }
  const go = () => {
    if (!looping) requestAnimationFrame(frame)
    looping = true
  }

  // the surface moves cards with place(); the effects go on top of wherever it puts them
  const place = gpu.place.bind(gpu)
  gpu.place = (id: string, x: number, y: number, w: number) => {
    place(id, x, y, w)
    if (fx.has(id)) apply(id)
  }

  restyle = () => {
    for (const line of lines.values()) line.destroy()
    lines.clear()
    dimmed = undefined
    go()
  }

  // ---------- selection ring ----------

  // the app draws it at the card's full size; while the card is pressed it has to shrink too
  gpu.drawRing = () => {
    const c = gpu.selected ? gpu.cards.get(gpu.selected) : null
    gpu.ring.visible = !!c?.w
    if (!c?.w) return
    const k = c.box.scale.x
    const w = Math.max(2, 1.5 / gpu.z)
    gpu.ring.clear().roundRect(c.box.x - w / 2, c.box.y - w / 2, c.w * k + w, c.w * c.ratio * k + w, 8 * k + w / 2).stroke({ width: w, color: 0x7aa2e0 })
  }
  surface.viewport.addEventListener("pointerup", () => setTimeout(go, 0))

  // ---------- hover ----------

  const onHover = surface.onHover
  surface.onHover = (id: string | null) => {
    onHover?.(id)
    // in quickly, out a little slower, so crossing the grid does not flicker
    if (hovered) of(hovered).hover = tween(value(of(hovered).hover, 0), 0, 180)
    hovered = id && gpu.cards.has(id) ? id : null
    if (hovered) of(hovered).hover = tween(value(of(hovered).hover, 0), 1, 100)
    surface.viewport.style.cursor = hovered && choice.hover !== "off" ? "pointer" : ""
    dimmed = tween(value(dimmed, 0), hovered && choice.hover === "dim" ? 1 : 0, hovered ? 120 : 220)
    go()
  }

  // ---------- press ----------

  const release = () => {
    if (!pressed) return
    of(pressed).press = tween(value(of(pressed).press, 1), 1, 160)
    pressed = null
    go()
  }
  surface.viewport.addEventListener("pointerdown", (e: PointerEvent) => {
    if (e.button !== 0 || choice.press === "off" || (e.target as Element).closest("[data-ui]")) return
    const r = surface.viewport.getBoundingClientRect()
    const id = surface.hit(e.clientX - r.left, e.clientY - r.top)
    if (!id || !gpu.cards.has(id)) return
    pressed = id
    downAt = [e.clientX, e.clientY]
    of(id).press = tween(value(of(id).press, 1), Number(choice.press), 120)
    go()
  })
  addEventListener("pointermove", (e) => {
    // a press that becomes a pan lets go of the card
    if (!pressed || Math.hypot(e.clientX - downAt[0]!, e.clientY - downAt[1]!) < 4) return
    release()
    surface.viewport.style.cursor = ""
  })
  addEventListener("pointerup", release)
  addEventListener("pointercancel", release)

  // ---------- replays: the same effects and the same neighbours, on a card already there ----------

  let replaying = false
  replay = (kind) => {
    if (replaying) return
    // the card in view with the most cards under it, so the column has something to do
    const z = surface.cam.z
    let id = ""
    let below: [string, any][] = []
    for (const [other, t] of surface.targets as Map<string, any>) {
      const sx = t.x * z + surface.cam.x
      const sy = t.y * z + surface.cam.y
      if (!gpu.cards.has(other) || sx < 270 || sx > surface.viewport.clientWidth - 100 || sy < 0 || sy > surface.viewport.clientHeight - 100) continue
      const under = [...surface.targets].filter(([, o]: any) => Math.abs(o.x - t.x) < 1 && o.y > t.y).sort((a: any, b: any) => a[1].y - b[1].y)
      if (!id || under.length > below.length) [id, below] = [other, under as [string, any][]]
    }
    if (!id) return
    replaying = true
    const all = surface.targets as Map<string, any>
    const mine = all.get(id)
    const without = new Map(all)
    without.delete(id)
    const up = below.length ? below[0]![1].y - mine.y : 0
    for (const [other, t] of below) without.set(other, { ...t, y: t.y - up })
    const show = (on: boolean, animated: boolean) => {
      const f = of(id)
      const scaled = kind === "enter" ? choice.enter === "rise" : choice.leave === "shrink"
      const ms = kind === "enter" ? 180 : 120
      f.alpha = tween(value(f.alpha, 1), on ? 1 : 0, animated ? ms : 0)
      f.scale = tween(value(f.scale, 1), on || !scaled || still.matches ? 1 : kind === "enter" ? 0.96 : 0.95, animated ? ms : 0)
      go()
    }
    const done = () => {
      fx.delete(id)
      replaying = false
    }
    if (kind === "leave") {
      show(false, choice.leave !== "off")
      surface.setTargets(without)
      setTimeout(() => {
        surface.setTargets(all)
        show(true, false)
        setTimeout(done, 100)
      }, 1300 * slow)
    } else {
      show(false, false)
      surface.setTargets(without)
      setTimeout(() => {
        surface.setTargets(all)
        show(true, choice.enter !== "off")
        setTimeout(done, 300 * slow)
      }, 800)
    }
  }

  // ---------- a new card, and a deleted one ----------

  // the first fill is not "new": only what arrives after it
  let armed = false
  setTimeout(() => (armed = true), 3000)
  const added = new Set<string>()
  const enter = (scaleFrom: number, f: Fx) => {
    f.alpha = tween(0, 1, 180)
    if (choice.enter === "rise") f.scale = tween(scaleFrom, 1, 180)
  }
  new MutationObserver((records) => {
    if (!armed || choice.enter === "off") return
    for (const r of records)
      for (const node of r.addedNodes) {
        const id = (node as HTMLElement).dataset?.node
        if (!id?.startsWith("job:")) continue
        const rise = choice.enter === "rise" && !still.matches
        ;(node as HTMLElement).firstElementChild?.animate([{ opacity: 0, ...(rise ? { scale: "0.96" } : {}) }, { opacity: 1, ...(rise ? { scale: "1" } : {}) }], { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" })
      }
  }).observe(surface.world, { childList: true })

  // a card that was already captured (several links, or a version that comes back)
  const add = gpu.add.bind(gpu)
  gpu.add = (id: string, info: unknown) => {
    const isNew = armed && !gpu.cards.has(id) && !added.has(id)
    add(id, info)
    added.add(id)
    if (isNew && choice.enter !== "off") {
      enter(0.96, of(id))
      go()
    }
  }

  const remove = gpu.remove.bind(gpu)
  gpu.remove = (id: string) => {
    added.delete(id)
    const c = gpu.cards.get(id)
    lines.get(id)?.destroy()
    lines.delete(id)
    const before = fx.get(id)
    fx.delete(id)
    if (!c || !armed || choice.leave === "off" || gpu.dead) return remove(id)
    // out of the surface's hands at once, so the neighbours close up while it fades
    const ghost = `ghost:${id}:${performance.now()}`
    gpu.cards.delete(id)
    gpu.fading.delete(id)
    gpu.cards.set(ghost, c)
    const f: Fx = { alpha: tween(value(before?.alpha, 1), 0, 120) }
    if (choice.leave === "shrink") f.scale = tween(1, 0.95, 120)
    const at = { x: c.box.x, y: c.box.y }
    const step = () => {
      if (gpu.dead || !gpu.cards.has(ghost)) return
      const k = value(f.scale, 1)
      for (const box of [c.box, c.tbox]) {
        if (!box) continue
        box.alpha = value(f.alpha, 1)
        box.scale.set(k)
        box.position.set(at.x + (c.w * (1 - k)) / 2, at.y + (c.w * c.ratio * (1 - k)) / 2)
      }
      gpu.dirty = true
      surface.wake()
      if (running(f.alpha)) requestAnimationFrame(step)
      else remove(ghost)
    }
    requestAnimationFrame(step)
  }
}

// ---------- replay buttons ----------

let replay: (kind: "enter" | "leave") => void = () => {}
let restyle = () => {}

const button = (parent: Element, label: string, run: (b: HTMLButtonElement) => void) => {
  const b = document.createElement("button")
  b.className = "lab-play"
  b.textContent = label
  b.onclick = () => run(b)
  parent.append(b)
  return b
}
const groups = panel.querySelectorAll(":scope > div")
button(groups[2]!, "▶ Replay add", () => replay("enter"))
button(groups[3]!, "▶ Replay delete", () => replay("leave"))

const extra = document.createElement("div")
extra.innerHTML = "<span>Capture in progress</span>"
panel.append(extra)
button(extra, "▶ Replay capture: now, A, B", () => {
  const card = [...(window as any).__surface.gpu.cards.values()][0]
  void replayCapture(/captures\/([^/]+)/.exec(card.base)![1]!, slow > 1 ? 3 : 1)
})

button(panel, "Slow motion: off", (b) => {
  slow = slow === 1 ? 5 : 1
  b.textContent = `Slow motion: ${slow === 1 ? "off" : "on"}`
})
// CSS transitions too (the card spring keeps its speed)
const pace = () => {
  if (slow > 1) for (const a of document.getAnimations()) a.playbackRate = 1 / slow
  requestAnimationFrame(pace)
}
pace()

// the app makes its surface after it mounts (twice under StrictMode): patch whichever is current
let patched: unknown
setInterval(() => {
  const s = (window as any).__surface
  if (s && s !== patched) patch((patched = s))
}, 100)
