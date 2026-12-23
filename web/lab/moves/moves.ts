// THROWAWAY: ways for many cards to change place at once. The real app, with the renderer
// patched from outside through window.__surface.
/* eslint-disable @typescript-eslint/no-explicit-any */
import "../../src/main"
import "../cards/cards.css"

const VARIANTS = [
  ["now", "Now", "Every card glides straight to its place."],
  ["cross", "Crossfade", "The canvas dips out, and comes back rearranged, settling forward a touch."],
  ["blur", "Crossfade + blur", "The same, going soft on the way, so the two layouts read as one change."],
  ["deal", "Deal in", "Fades out at once, then the new layout arrives column by column."],
  ["lead", "Results lead", "Search results glide to the top over a cleared canvas; the rest reappear after. Grouping crossfades."],
  ["ghost", "Ghost travel", "Cards turn faint and small while they travel, then fill back in."],
] as const
const still = matchMedia("(prefers-reduced-motion: reduce)")
const params = new URLSearchParams(location.search)
let variant: string = VARIANTS.find(([id]) => id === params.get("v"))?.[0] ?? "cross"
let slow = 1

function patch(s: any) {
  const gpu = s.gpu
  const setTargets = s.setTargets.bind(s)
  const flyTo = s.flyTo.bind(s)
  const restore = s.restore.bind(s)
  const tick = s.tick
  // slow motion for the springs and the camera: the surface is told less time has passed
  s.tick = (now: number) => {
    s.last = now - (now - s.last) / slow
    tick(now)
  }

  let latest: Map<string, any> | null = null // where things end up, while a change is playing
  let camera: any = null
  let hiding = false // nothing is on screen: the camera may jump instead of flying
  let timers: number[] = []
  const after = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms * slow))
  const alpha = (id: string, to: number, ms: number, scale = 1) => {
    const card = gpu.cards.get(id)
    if (card) gpu.animate(id, card, scale, to, ms * slow)
    else s.nodes.get(id)?.el.animate([{ opacity: to }], { duration: ms * slow, fill: "forwards" })
  }
  const snap = (id: string, t: any) => {
    const n = s.nodes.get(id)
    if (!n) return
    Object.assign(n, { x: t.x, y: t.y, vx: 0, vy: 0, asleep: true })
    s.move(n)
    gpu.place(id, t.x, t.y, t.w)
  }
  const show = (id: string, delay = 0) => {
    const card = gpu.cards.get(id)
    if (delay) return void after(delay, () => show(id))
    if (card && !still.matches) {
      card.k = 0.96
      gpu.transform(card)
    }
    alpha(id, 1, 200)
  }

  // ---------- the whole canvas as one surface ----------

  const EASE = "cubic-bezier(0.23, 1, 0.32, 1)"
  let running: Animation[] = []
  /** Fades and scales the pictures and the elements together, about the middle of the view. */
  const surface = (from: [number, number, number], to: [number, number, number], ms: number) => {
    running.forEach((a) => a.cancel())
    const canvas = s.viewport.querySelector("canvas.cv-gpu") as HTMLElement
    running = [canvas, s.world as HTMLElement].map((el) => {
      // the world's origin is its corner, the canvas's its middle
      const shift = (k: number) => (el === canvas ? "0px 0px" : `${(s.vw / 2) * (1 - k)}px ${(s.vh / 2) * (1 - k)}px`)
      const frame = ([opacity, k, blur]: number[]) => ({ opacity, scale: String(k), translate: shift(k!), filter: `blur(${blur}px)` })
      return el.animate([frame(from), frame(to)], { duration: ms * slow, easing: EASE, fill: "forwards" })
    })
  }
  const crossfade = (targets: Map<string, any>, blur: number) => {
    latest = targets
    hiding = true
    surface([1, 1, 0], [0, 0.99, blur], 90)
    after(90, () => {
      const to = latest!
      for (const [id] of s.nodes) if (to.has(id) && s.nodes.get(id).placed) snap(id, to.get(id))
      setTargets(to)
      if (camera) jumpCamera(camera)
      // two frames for the pictures to be drawn where they now are
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          surface([0, 0.985, blur], [1, 1, 0], 240)
          after(250, () => {
            running.forEach((a) => a.cancel())
            finish()
          })
        })
      )
    })
  }

  /** The cards a search found: they are laid out above everything else, and the heading counts them. */
  let found: string[] = []
  const results = (targets: Map<string, any>) => {
    const heading = [...s.world.querySelectorAll(".cv-label")].find((e) => e.textContent?.startsWith("Results"))
    const n = Number(heading?.querySelector("span")?.textContent ?? 0)
    return [...targets]
      .filter(([id]) => gpu.cards.has(id))
      .sort((a, b) => a[1].y - b[1].y)
      .slice(0, n)
      .map(([id]) => id)
  }
  const jumpCamera = (f: any) => {
    s.fly = null
    s.cam.z = Math.exp(f.lz)
    s.cam.x = s.vw / 2 - f.cx * s.cam.z
    s.cam.y = s.vh / 2 - f.cy * s.cam.z
    s.applyCam()
  }
  const finish = () => {
    latest = null
    camera = null
    hiding = false
    timers = []
  }

  /** The cards that change place, with how far each goes. */
  const movers = (targets: Map<string, any>) =>
    [...s.nodes]
      .flatMap(([id, n]: any) => {
        const t = targets.get(id)
        return t && n.placed && !id.startsWith("label:") ? [{ id, n, t, far: Math.hypot(t.x - n.x, t.y - n.y) }] : []
      })
      .filter((m) => m.far > 2)

  s.setTargets = (targets: Map<string, any>) => {
    if (latest) return void (latest = targets)
    const moving = movers(targets)
    // a card or two making room is fine as it is: this is for when the view rearranges
    if (variant === "now" || still.matches || moving.filter((m) => m.far > 240).length < 3) return setTargets(targets)

    if (variant === "cross") crossfade(targets, 0)
    else if (variant === "blur") crossfade(targets, 7)
    else if (variant === "deal") {
      latest = targets
      hiding = true
      for (const [id] of s.nodes) alpha(id, 0, 90)
      after(100, () => {
        const to = latest!
        for (const [id] of s.nodes) if (to.has(id) && s.nodes.get(id).placed) snap(id, to.get(id))
        setTargets(to)
        if (camera) jumpCamera(camera)
        const columns = [...new Set([...to.values()].map((t: any) => Math.round(t.x)))].sort((a, b) => a - b)
        const step = Math.min(40, 240 / Math.max(1, columns.length - 1))
        for (const [id] of s.nodes) {
          const t = to.get(id)
          if (t) show(id, id.startsWith("label:") ? 0 : columns.indexOf(Math.round(t.x)) * step)
        }
        after(480, finish)
      })
    } else if (variant === "lead") {
      // searching: the results; clearing: the ones that were results
      const now = results(targets)
      const lead = now.length ? now : found
      found = now
      if (!lead.length) return crossfade(targets, 0)
      latest = targets
      const rest = moving.filter((m) => !lead.includes(m.id))
      const held = new Map(targets)
      for (const m of rest) {
        held.set(m.id, { ...m.t, x: m.n.x, y: m.n.y })
        alpha(m.id, 0, 90)
      }
      for (const id of lead) {
        const card = gpu.cards.get(id)
        if (!card) continue
        gpu.cardLayer.addChild(card.box)
        if (card.tbox) gpu.textLayer.addChild(card.tbox)
      }
      setTargets(held)
      after(280, () => {
        for (const m of rest) snap(m.id, latest!.get(m.id) ?? m.t)
        setTargets(latest!)
        for (const m of rest) show(m.id)
        after(220, finish)
      })
    } else {
      latest = targets
      for (const m of moving) alpha(m.id, 0.28, 90, 0.9)
      setTargets(targets)
      after(230, () => {
        setTargets(latest!)
        for (const m of moving) alpha(m.id, 1, 220)
        finish()
      })
    }
  }

  const faded = () => variant === "cross" || variant === "blur" || variant === "deal"

  // in a crossfade the camera moves while nothing is visible
  s.flyTo = (rect: any, maxZ = 1) => {
    if (hiding) return void (camera = s.frameFor(rect, maxZ))
    flyTo(rect, maxZ)
  }
  // clearing a search moves the camera before the cards are told: wait to see whether they move
  s.restore = (to: any) => {
    if (!faded()) return restore(to)
    setTimeout(() => (latest ? (camera = to) : restore(to)), 30)
  }
}

// ---------- picker ----------

const panel = document.createElement("nav")
panel.className = "lab"
panel.setAttribute("data-ui", "")
panel.style.width = "230px"
const about = document.createElement("p")
about.style.cssText = "padding: 6px 4px 8px; line-height: 1.45; color: rgb(255 255 255 / 0.6)"
const button = (label: string, run: (b: HTMLButtonElement) => void) => {
  const b = document.createElement("button")
  b.textContent = label
  b.onclick = () => run(b)
  panel.append(b)
  return b
}
const choices = VARIANTS.map(([id, name, what]) =>
  button(name, () => {
    variant = id
    params.set("v", id)
    history.replaceState(null, "", `?${params}`)
    mark()
    about.textContent = what
  })
)
const mark = () =>
  choices.forEach((b, i) => {
    const on = VARIANTS[i]![0] === variant
    b.setAttribute("aria-pressed", String(on))
    b.style.background = on ? "rgb(255 255 255 / 0.15)" : ""
  })
mark()
about.textContent = VARIANTS.find(([id]) => id === variant)![2]
panel.append(about)

const field = () => document.querySelector<HTMLInputElement>("[data-slot=command-input]")!
const key = (k: string) => field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }))
button("▶ Group / ungroup", () => document.querySelector<HTMLButtonElement>('[aria-label="Group by page type"]')!.click())
button("▶ Search “pricing”", () => {
  field().focus()
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), "pricing")
  field().dispatchEvent(new Event("input", { bubbles: true }))
  setTimeout(() => key("Enter"), 120)
})
button("▶ Clear the search", () => {
  field().blur()
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
})
button("Slow motion: off", (b) => {
  slow = slow === 1 ? 4 : 1
  b.textContent = `Slow motion: ${slow === 1 ? "off" : "on"}`
})
document.body.append(panel)

let patched: unknown
setInterval(() => {
  const s = (window as any).__surface
  if (s && s !== patched) patch((patched = s))
}, 100)
