// Cards drawn on the GPU with PixiJS: the picture, its title and
// address, and the "Partial" / "Blocked" flag.
//
// Why this exists: drawn as DOM, 520 cards topped out at 65–86 frames per second, and the
// browser either dropped the pictures during a fast zoom-out or stuttered to keep them. Here
// a picture is a texture. The browser never redraws it, so nothing disappears and nothing
// "sharpens" after the camera rests; zooming only changes how the texture is sampled.
//
// How a change of zoom is kept from showing:
//  - every texture carries smaller copies of itself (mipmaps), so getting smaller on screen
//    is continuous: there is no swap to see on the way out
//  - a larger picture is asked for before the one on screen runs out of pixels, and for
//    where the zoom is heading, not where it is (the Surface decides; see updateDetailGpu)
//  - on a long jump the next width up is loaded alongside the final one, because it arrives
//    several times sooner
//  - what does arrive fades in over the picture it replaces
//
// What a card is made of:
//  - a small picture (the first width) that stays for as long as the card exists, so a card
//    in view always has something to show, however fast the camera moves
//  - on top of it, the width the zoom calls for
//  - its text, drawn once into a texture with the page's own font, at the size the zoom needs
//
// What stays in DOM, above this canvas: cards that are being captured, failed cards, added
// images and videos, group labels and match scores. The Surface keeps the two in step.
import { Container, ImageSource, Rectangle, Sprite, Texture, TextureSource, autoDetectRenderer, generateTextureBatchBitGl, getMaxTexturesPerBatch, type Renderer, type WebGLRenderer } from "pixi.js"
import { toast } from "sonner"
import { desktop } from "@/lib/api"

const FADE_MS = 140
/** A picture that did not load is asked for again after 1, 2, 4, 8 and 16 seconds, then left alone. */
const PICTURE_TRIES = 5
// Handing a picture's pixels to the GPU costs about 5 ms per million (measured), taken from
// the time the GPU has for drawing frames. So uploads are metered by the clock, not by the
// frame: this many pixels per second, whatever the frame rate, a strip at a time.
const UPLOAD_PIXELS_PER_S = 60_000_000
const UPLOAD_BURST = 450_000
// Share of the main thread's time that may go to drawing titles into textures.
const TEXT_SHARE = 0.2
const TEXT_BURST_MS = 1.5
const CARD_W = 240
const META_H = 46 // the title and address block under the picture, in card pixels
const CORNER = 8 / CARD_W // the card's 8 px radius, as a share of its width
/** Moves a picture's texture coordinates clear of everyone else's, which is how the shader knows one. */
const PICTURE_UV = 2
/** How light the line inside a picture's edge is: it keeps near-black pages from losing their edge. */
const HAIRLINE = 0.12
/** How small a card gets while it is pressed. */
const PRESS_SCALE = 0.99
const FONT = `"Geist Variable", sans-serif`
const TITLE_FONT = `500 13px ${FONT}`
const SUB_FONT = `400 12px ${FONT}`
const FLAG_FONT = `500 11px ${FONT}`
const FLAG_SCALE = 4.5
// Text is drawn by the CPU. A GPU-backed 2D canvas has to compile its text shaders the first
// time it draws, which stalled the GPU for a few hundred milliseconds in the middle of the
// first zoom; a title is small enough that the CPU draws it in a fraction of a millisecond.
const SOFTWARE = { willReadFrequently: true } as const

// Mipmaps make a texture smooth at any smaller size, but by blending in a half-size copy
// they also make it softer than it has to be: a picture drawn at 70% of its size came out
// visibly softer than the browser's own scaling. Sampling a little "closer" than the GPU
// would by itself (a negative level-of-detail bias) keeps the smoothness and gives the
// sharpness back. PixiJS has no setting for it, so the one line of its sprite shader that
// samples the texture is rewritten before the renderer is made.
//
// The same place cuts a picture's rounded corners and draws the line inside its edge. Both are
// worked out from the size the card has on screen at that moment, so the corner is smooth and the
// line is one whole pixel at every zoom. Part of the picture itself, they were scaled with it: soft
// when it was drawn smaller, thick and rough when larger.
const LOD_BIAS = -0.7
let sharpened = false
function sharpenSampling() {
  if (sharpened) return
  sharpened = true
  const bit = generateTextureBatchBitGl(getMaxTexturesPerBatch()) as { fragment?: { main?: string } }
  if (!bit.fragment?.main) return
  const line = Math.max(1, Math.round((window.devicePixelRatio || 1) * 0.75)).toFixed(1)
  // PixiJS moves the version line to the top of the program; without it there is no fwidth
  bit.fragment.main = `
    #version 300 es
    float isPicture = step(1.5, vUV.x);
    vec2 uv = vec2(vUV.x - ${PICTURE_UV.toFixed(1)} * isPicture, vUV.y);
    vec2 size = 1.0 / max(fwidth(vUV), vec2(1e-6));
    ${bit.fragment.main.replace(/texture\((uTextures\[\d+\]), vUV\)/g, `texture($1, uv, ${LOD_BIAS.toFixed(2)})`)}
    if (isPicture > 0.5) {
      float radius = size.x * ${CORNER.toFixed(6)};
      vec2 q = abs(uv - 0.5) * size - size * 0.5 + radius;
      float edge = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
      float inside = clamp(0.5 - edge, 0.0, 1.0);
      float border = inside - clamp(0.5 - ${line} - edge, 0.0, 1.0);
      outColor = mix(outColor, vec4(1.0), border * ${HAIRLINE} * smoothstep(20.0, 80.0, size.x)) * inside;
    }
  `
}

type Layer = { sprite: Sprite; size: number; bytes: number; from: number }
/** a picture that has been decoded and is on its way to the GPU, strip by strip */
type Arrival = { id: string; size: number; key: number; width: number; height: number; strips: ImageBitmap[]; done: number; y: number; source: TextureSource | null }
type Card = {
  box: Container
  /** where the surface has put it, before any press or leaving is applied */
  x: number
  y: number
  k: number
  /** it has arrived where it belongs, so it may sit on whole pixels */
  rest: boolean
  w: number
  ratio: number
  base: string
  sizes: number[]
  /** the card's shape, until it has a picture */
  blank: Sprite | null
  /** the small picture that never leaves */
  bottom: Layer | null
  /** the picture for the current zoom, and the one fading in over it */
  detail: Layer | null
  next: Layer | null
  /** the pictures of what the card showed before, kept until the new one covers them */
  stale: Layer[]
  want: number
  /** widths being fetched: width → request */
  loads: Map<number, number>
  title: string
  sub: string
  flag: string
  /** The count of versions of the address, drawn at the picture's top right; empty for a single version. */
  badge: string
  /** the badge as drawn, so a changed count swaps only it */
  badgeSprite: Sprite | null
  /** title and address, cut to fit once */
  fitted: [string, string] | null
  tbox: Container | null
  text: Layer | null
  textNext: Layer | null
  textWant: number
  textQueued: boolean
}

export type CardInfo = { base: string; sizes: number[]; ratio: number; title: string; sub: string; flag: string; badge: string }

/** What a card is before its picture: the shape and colour of the card itself. */
const BLANK = 0x222222
const blankTexture = () => {
  const cv = new OffscreenCanvas(2, 2)
  const ctx = cv.getContext("2d")!
  ctx.fillStyle = "#fff"
  ctx.fillRect(0, 0, 2, 2)
  // with a picture's coordinates, so it gets a picture's corners and line
  return new Texture({ source: new ImageSource({ resource: cv.transferToImageBitmap() }), frame: new Rectangle(PICTURE_UV * 2, 0, 2, 2) })
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

export class GpuPictures {
  /** called when a card's picture has finished changing */
  onSettled: ((id: string) => void) | null = null
  textureBytes = 0
  /** how the last frame's time was spent, for the benchmarks */
  timing = { mount: 0, mounted: 0, render: 0 }

  private renderer: Renderer | null = null
  private stage = new Container()
  private world = new Container({ isRenderGroup: true })
  private cardLayer = new Container()
  // its own group, so fading every title in or out is one number and not a thousand
  private textLayer = new Container({ isRenderGroup: true })
  private tweens = new Map<string, { k0: number; k1: number; a0: number; a1: number; start: number; ms: number; done: (() => void) | undefined }>()
  private cards = new Map<string, Card>()
  private worker = new Worker(new URL("./picture-worker.ts", import.meta.url), { type: "module" })
  private requests = new Map<number, { id: string; size: number }>()
  /** failed loads in a row, by card */
  private failed = new Map<string, number>()
  private arrived: Arrival[] = []
  private uploadAllowance = UPLOAD_BURST
  private textAllowance = TEXT_BURST_MS
  private lastFrame = 0
  private textQueue: string[] = []
  private fading = new Set<string>()
  private flags = new Map<string, { texture: Texture; w: number; h: number }>()
  private scratch = new Map<number, OffscreenCanvas>()
  private fontsReady = false
  private ink = { text: "#ebebeb", faint: "#747474" }
  private nextKey = 1
  private dirty = true
  private dead = false
  private textAlpha = -1
  private blank: Texture | null = null
  private snap = false
  private z = 1
  private still = matchMedia("(prefers-reduced-motion: reduce)").matches
  private viewport: HTMLElement
  private wake: () => void

  constructor(viewport: HTMLElement, wake: () => void) {
    this.viewport = viewport
    this.wake = wake
    this.world.addChild(this.cardLayer, this.textLayer)
    this.stage.addChild(this.world)
    this.worker.onmessage = (e: MessageEvent<{ key: number; width?: number; height?: number; strips?: ImageBitmap[]; error?: string }>) => this.onArrive(e.data)
    const css = getComputedStyle(viewport)
    this.ink = { text: css.getPropertyValue("--foreground").trim() || this.ink.text, faint: css.getPropertyValue("--faint").trim() || this.ink.faint }
    // text drawn before the font has loaded would be drawn in the wrong font, for good
    void Promise.all([TITLE_FONT, SUB_FONT, FLAG_FONT].map((f) => document.fonts.load(f))).then(() => {
      this.fontsReady = true
      this.wake()
    })
    void this.init()
  }

  private async init() {
    try {
      await this.start()
    } catch (e) {
      console.error(e)
      // without this the canvas is just empty: the cards' elements are hidden, waiting to be drawn
      toast("This browser could not draw the canvas. Turn on hardware acceleration (WebGL) and reload.", { id: "no-webgl", duration: Infinity })
    }
  }

  private async start() {
    sharpenSampling()
    const renderer = await autoDetectRenderer({
      preference: "webgl",
      width: Math.max(1, this.viewport.clientWidth),
      height: Math.max(1, this.viewport.clientHeight),
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      backgroundAlpha: 0,
      antialias: false,
      powerPreference: "high-performance",
      // the canvas draws only when something changed, so "unused for a while" would be wrong
      gcActive: false,
    })
    if (this.dead) return renderer.destroy(true)
    // PixiJS falls back to a 2D renderer, which cannot take the uploads this canvas makes
    if (!("gl" in renderer)) {
      renderer.destroy(true)
      throw new Error("No WebGL")
    }
    this.renderer = renderer
    const canvas = renderer.canvas as HTMLCanvasElement
    canvas.className = "cv-gpu"
    this.viewport.prepend(canvas)
    // after PixiJS's own listener, and a turn later, so its context is ready again
    canvas.addEventListener("webglcontextrestored", () => setTimeout(() => !this.dead && this.restore()))
    this.dirty = true
    this.wake()
  }

  destroy() {
    this.dead = true
    this.worker.terminate()
    for (const a of this.arrived) this.abandon(a)
    for (const id of [...this.cards.keys()]) this.remove(id)
    for (const f of this.flags.values()) f.texture.destroy(true)
    this.renderer?.destroy(true)
    this.renderer = null
  }

  resize(w: number, h: number) {
    if (!this.renderer || w < 1 || h < 1) return
    this.renderer.resize(w, h, window.devicePixelRatio || 1)
    for (const c of this.cards.values()) this.transform(c)
    this.dirty = true
  }

  // ---------- cards ----------

  add(id: string, info: CardInfo) {
    if (this.cards.has(id)) return
    const box = new Container()
    this.cardLayer.addChild(box)
    const blank = new Sprite((this.blank ??= blankTexture()))
    blank.tint = BLANK
    box.addChild(blank)
    this.cards.set(id, { box, x: 0, y: 0, k: 1, rest: false, w: 0, ratio: info.ratio, base: info.base, sizes: info.sizes, blank, bottom: null, detail: null, next: null, stale: [], want: 0, loads: new Map(), title: info.title, sub: info.sub, flag: info.flag, badge: info.badge, badgeSprite: null, fitted: null, tbox: null, text: null, textNext: null, textWant: 0, textQueued: false })
    this.dirty = true
  }

  /** The card now shows something else: the old picture stays until the new one has faded in over it. */
  update(id: string, info: CardInfo) {
    const c = this.cards.get(id)
    if (!c) return
    if (info.base !== c.base) {
      for (const key of c.loads.values()) this.cancel(key)
      c.loads.clear()
      c.stale.push(...[c.bottom, c.detail, c.next].filter((l): l is Layer => !!l))
      c.bottom = c.detail = c.next = null
      c.want = 0
      this.fading.delete(id)
    }
    Object.assign(c, { base: info.base, sizes: info.sizes, ratio: info.ratio, title: info.title, sub: info.sub, flag: info.flag })
    for (const l of [...c.stale, c.bottom, c.detail, c.next]) l?.sprite.setSize(c.w, c.w * c.ratio)
    // the words are drawn again when the Surface next asks for them
    this.dropText(c)
    c.fitted = null
    this.dirty = true
  }

  private dropText(c: Card) {
    this.drop(c.text)
    this.drop(c.textNext)
    c.text = c.textNext = null
    c.tbox?.destroy({ children: true })
    c.tbox = null
    c.badgeSprite = null
    c.textWant = 0
  }

  /** A site gained or lost a page: swap the badge alone, keeping the picture and the text. */
  setBadge(id: string, badge: string) {
    const c = this.cards.get(id)
    if (!c || c.badge === badge) return
    c.badge = badge
    c.badgeSprite?.destroy()
    c.badgeSprite = null
    if (c.tbox && badge) c.tbox.addChild((c.badgeSprite = this.flagSprite(badge, true)))
    this.dirty = true
  }

  remove(id: string) {
    const c = this.cards.get(id)
    if (!c) return
    for (const key of c.loads.values()) this.cancel(key)
    for (const l of [c.bottom, c.detail, c.next, c.text, c.textNext, ...c.stale]) this.drop(l)
    c.blank?.destroy()
    c.box.destroy()
    c.tbox?.destroy({ children: true })
    this.cards.delete(id)
    this.failed.delete(id)
    this.fading.delete(id)
    this.dirty = true
  }

  place(id: string, x: number, y: number, w: number, rest: boolean) {
    const c = this.cards.get(id)
    if (!c) return
    c.x = x
    c.y = y
    c.rest = rest
    if (c.w !== w) {
      c.w = w
      for (const l of [c.bottom, c.detail, c.next]) l?.sprite.setSize(w, w * c.ratio)
      c.blank?.setSize(w, w * c.ratio)
      this.layoutText(c)
    }
    this.transform(c)
    this.dirty = true
  }

  /** With `snap`, cards at rest are drawn from whole pixel to whole pixel (x and y have to be whole too). */
  camera(x: number, y: number, z: number, snap: boolean) {
    this.world.position.set(x, y)
    this.world.scale.set(z)
    if (snap !== this.snap || (snap && z !== this.z)) {
      this.snap = snap
      this.z = z
      for (const c of this.cards.values()) this.transform(c)
    }
    // text is unreadable below about half size: it fades out there instead of popping
    const a = smooth(0.4, 0.5, z)
    if (a !== this.textAlpha) {
      this.textAlpha = a
      this.textLayer.alpha = a
      if (this.textLayer.visible !== a > 0) this.textLayer.visible = a > 0
    }
    this.dirty = true
  }

  /** The width that is fully on screen for this card. 0 while it has no picture at all. */
  shown(id: string) {
    const c = this.cards.get(id)
    if (!c) return 0
    if (c.detail) return c.detail.size
    return c.bottom && c.bottom.from === 0 ? c.bottom.size : 0
  }

  /** Whether anything is drawn for this card yet, even mid-fade. */
  hasPicture(id: string) {
    const c = this.cards.get(id)
    return !!c && !!(c.bottom || c.detail || c.next)
  }

  /** The text scale that is on screen for this card. 0 when it has none. */
  textShown(id: string) {
    return this.cards.get(id)?.text?.size ?? 0
  }

  // ---------- pictures ----------

  /** Ask for a card's picture at this width. Loading, fading and letting go happen here. */
  want(id: string, size: number) {
    const c = this.cards.get(id)
    if (!c) return
    c.want = size
    const small = c.sizes[0]
    if (!c.bottom && !c.loads.has(small)) this.load(id, c, small)
    const top = c.next?.size ?? c.detail?.size ?? small
    // on a long jump (four times the width or more), the next width up as well: it is on
    // screen several times sooner, and costs a small fraction of what the final one does
    const step = size >= top * 4 ? c.sizes.find((s) => s > top) : undefined
    for (const [s, key] of c.loads) {
      if (s === small || s === size || s === step) continue
      this.cancel(key)
      c.loads.delete(s)
    }
    if (size > top) {
      if (!c.loads.has(size)) this.load(id, c, size)
      if (step && step < size && !c.loads.has(step)) this.load(id, c, step)
    } else if (size <= small) {
      if (c.detail || c.next) this.settle(id, c)
    } else if (size < top) {
      if (c.detail?.size === size) {
        // changed its mind mid-fade: the picture underneath is already the right one
        this.drop(c.next)
        c.next = null
        this.dirty = true
      } else if (!c.loads.has(size)) this.load(id, c, size)
    }
  }

  private load(id: string, c: Card, size: number) {
    const key = this.nextKey++
    c.loads.set(size, key)
    this.requests.set(key, { id, size })
    this.worker.postMessage({ type: "load", key, url: `${c.base}?w=${size}` })
  }

  private cancel(key: number) {
    if (!key || !this.requests.delete(key)) return
    this.worker.postMessage({ type: "cancel", key })
  }

  private onArrive(m: { key: number; width?: number; height?: number; strips?: ImageBitmap[]; error?: string }) {
    const req = this.requests.get(m.key)
    this.requests.delete(m.key)
    const c = req && this.cards.get(req.id)
    if (!req || !c || !m.strips) {
      m.strips?.forEach((b) => b.close())
      if (req && c && c.loads.get(req.size) === m.key) c.loads.delete(req.size)
      if (req && c && m.error) this.retry(req.id, c)
      return
    }
    this.failed.delete(req.id)
    this.arrived.push({ id: req.id, size: req.size, key: m.key, width: m.width!, height: m.height!, strips: m.strips, done: 0, y: 0, source: null })
    this.wake()
  }

  private retry(id: string, c: Card) {
    // nothing to ask yet: that is no failure
    if (desktop?.setup) return void desktop.up.then(() => !this.dead && this.cards.get(id) === c && this.want(id, c.want))
    const tries = (this.failed.get(id) ?? 0) + 1
    this.failed.set(id, tries)
    if (tries > PICTURE_TRIES) return
    setTimeout(() => !this.dead && this.cards.get(id) === c && this.want(id, c.want), 1000 * 2 ** (tries - 1))
  }

  // A lost graphics context takes every texture with it, and one uploaded in strips has nothing
  // to be made again from. So everything is let go and asked for as if the cards were new.
  private restore() {
    this.arrived.splice(0).forEach((a) => this.abandon(a))
    for (const [id, c] of this.cards) {
      for (const key of c.loads.values()) this.cancel(key)
      c.loads.clear()
      for (const l of [c.bottom, c.detail, c.next, ...c.stale.splice(0)]) this.drop(l)
      c.bottom = c.detail = c.next = null
      this.fading.delete(id)
      const words = c.textWant
      this.dropText(c)
      c.textQueued = false
      this.want(id, c.want || c.sizes[0])
      if (words) this.text(id, words)
    }
    this.textQueue = [...new Set(this.textQueue)]
    this.dirty = true
    this.wake()
  }

  private abandon(a: Arrival) {
    a.strips.forEach((b) => b.close())
    a.source?.destroy()
  }

  private sourceOptions = { autoGenerateMipmaps: true, scaleMode: "linear", mipmapFilter: "linear", alphaMode: "premultiplied-alpha" } as const

  private layer(source: TextureSource, size: number, pixels: number, now: number, picture = false): Layer {
    const bytes = Math.round(pixels * 4 * 1.34)
    this.textureBytes += bytes
    const { width, height } = source
    return { sprite: new Sprite(new Texture(picture ? { source, frame: new Rectangle(PICTURE_UV * width, 0, width, height) } : { source })), size, bytes, from: now }
  }

  /** A whole bitmap, uploaded in one go. For text. */
  private layerFrom(bitmap: ImageBitmap, size: number, now: number) {
    // Smaller copies of itself (mipmaps), blended: drawn at any size below its own it stays
    // smooth, which is what makes zooming out a continuous change and not a swap.
    const source = new ImageSource({ resource: bitmap, ...this.sourceOptions })
    // upload now, inside the budget, instead of whenever it is first drawn
    this.renderer!.texture.initSource(source)
    return this.layer(source, size, bitmap.width * bitmap.height, now)
  }

  // Put arrived pictures on the GPU at a bounded rate, so that a burst of them (or one large
  // one) never takes a frame's worth of the GPU's time.
  private mountArrived(now: number) {
    while (this.arrived.length && this.uploadAllowance > 0) {
      const a = this.arrived[0]
      const c = this.cards.get(a.id)
      const small = c?.sizes[0] ?? 0
      const top = c ? (c.next?.size ?? c.detail?.size ?? small) : 0
      const isBottom = !!c && a.size === small && !c.bottom
      // no longer asked for, or overtaken by something at least as sharp
      if (!c || c.loads.get(a.size) !== a.key || (!isBottom && a.size <= top && a.size !== c.want)) {
        if (c && c.loads.get(a.size) === a.key) c.loads.delete(a.size)
        this.abandon(a)
        this.arrived.shift()
        continue
      }
      let source: TextureSource
      if (a.strips.length === 1) {
        this.uploadAllowance -= a.width * a.height
        source = new ImageSource({ resource: a.strips[0], ...this.sourceOptions })
        this.renderer!.texture.initSource(source)
      } else {
        // strips go in through WebGL directly: PixiJS can upload a whole image, not a part of one
        const webgl = this.renderer as WebGLRenderer
        const gl = webgl.gl
        if (!a.source) {
          a.source = new TextureSource({ width: a.width, height: a.height, ...this.sourceOptions })
          webgl.texture.initSource(a.source)
        }
        webgl.texture.bindSource(a.source, 0)
        while (a.done < a.strips.length && this.uploadAllowance > 0) {
          const strip = a.strips[a.done++]
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, a.y, gl.RGBA, gl.UNSIGNED_BYTE, strip)
          a.y += strip.height
          this.uploadAllowance -= strip.width * strip.height
          strip.close()
        }
        if (a.done < a.strips.length) break
        gl.generateMipmap(gl.TEXTURE_2D)
        source = a.source
        a.source = null
      }
      this.arrived.shift()
      c.loads.delete(a.size)
      const layer = this.layer(source, a.size, a.width * a.height, now, true)
      layer.sprite.setSize(c.w, c.w * c.ratio)
      if (isBottom) {
        c.bottom = layer
        c.box.addChildAt(layer.sprite, c.stale.length + (c.blank ? 1 : 0))
        // under a picture that is already there, it has nothing to fade in from
        if (c.detail || this.still) layer.from = 0
      } else if (a.size > top) {
        if (c.next) {
          // the step arrived first and is still fading: it becomes the picture underneath
          c.next.from = 0
          c.next.sprite.alpha = 1
          this.drop(c.detail)
          c.detail = c.next
        }
        c.next = layer
        c.box.addChild(layer.sprite)
        if (this.still) layer.from = 0
      } else {
        // smaller than what is shown: memory being given back while nothing moves. Not something to watch.
        layer.from = 0
        this.drop(c.next)
        this.drop(c.detail)
        c.next = null
        c.detail = layer
        c.box.addChild(layer.sprite)
      }
      layer.sprite.alpha = layer.from ? 0 : 1
      this.under(c)
      if (layer.from) this.fading.add(a.id)
      else this.settle(a.id, c)
      this.dirty = true
    }
  }

  // Two smooth corners on top of each other are a rough one.
  private under(c: Card) {
    if (c.blank && c.bottom && c.bottom.from === 0) {
      c.blank.destroy()
      c.blank = null
    }
    if (c.bottom) c.bottom.sprite.visible = !(c.detail && c.detail.from === 0)
  }

  // A card has stopped changing: promote what faded in, let go of what it covered.
  private settle(id: string, c: Card) {
    if ([c.bottom, c.detail, c.next].some((l) => l && l.from === 0)) c.stale.splice(0).forEach((l) => this.drop(l))
    if (c.next && c.next.from === 0) {
      this.drop(c.detail)
      c.detail = c.next
      c.next = null
    }
    if (c.want <= c.sizes[0] && c.bottom && c.bottom.from === 0) {
      this.drop(c.detail)
      this.drop(c.next)
      c.detail = c.next = null
    }
    if (c.textNext && c.textNext.from === 0) {
      this.drop(c.text)
      c.text = c.textNext
      c.textNext = null
    }
    this.under(c)
    this.dirty = true
    this.onSettled?.(id)
  }

  private drop(l: Layer | null) {
    if (!l) return
    this.textureBytes -= l.bytes
    const bitmap = l.sprite.texture.source.resource as ImageBitmap | null | undefined
    l.sprite.destroy({ texture: true, textureSource: true })
    bitmap?.close?.()
  }

  // ---------- text ----------

  /** Ask for a card's text at this many texture pixels per card pixel. 0 lets it go. */
  text(id: string, scale: number) {
    const c = this.cards.get(id)
    if (!c || c.textWant === scale) return
    c.textWant = scale
    if (!scale) {
      this.dropText(c)
      this.dirty = true
      return
    }
    if ((c.textNext?.size ?? c.text?.size ?? 0) >= scale || c.textQueued) return
    c.textQueued = true
    this.textQueue.push(id)
    this.wake()
  }

  private canvasFor(scale: number) {
    let cv = this.scratch.get(scale)
    if (!cv) this.scratch.set(scale, (cv = new OffscreenCanvas(Math.round(CARD_W * scale), Math.round(META_H * scale))))
    return cv
  }

  // Titles are cut to one line with "…", as the DOM card does.
  private fit(ctx: OffscreenCanvasRenderingContext2D, s: string, max: number) {
    if (ctx.measureText(s).width <= max) return s
    let lo = 0
    let hi = s.length
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (ctx.measureText(s.slice(0, mid).trimEnd() + "…").width <= max) lo = mid
      else hi = mid - 1
    }
    return s.slice(0, lo).trimEnd() + "…"
  }

  // The browser draws the text, with the page's font, once, into a texture. From then on it
  // is a picture like the screenshot: zooming never asks the browser to draw it again.
  private drawTexts(now: number) {
    const started = performance.now()
    while (this.textQueue.length) {
      if (performance.now() - started > this.textAllowance) break
      const id = this.textQueue.shift()!
      const c = this.cards.get(id)
      if (!c) continue
      c.textQueued = false
      const scale = c.textWant
      if (!scale || (c.textNext?.size ?? c.text?.size ?? 0) >= scale) continue
      const cv = this.canvasFor(scale)
      const ctx = cv.getContext("2d", SOFTWARE)!
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, CARD_W, META_H)
      ctx.textBaseline = "alphabetic"
      ctx.font = TITLE_FONT
      c.fitted ??= [this.fit(ctx, c.title, CARD_W - 4), ""]
      ctx.fillStyle = this.ink.text
      ctx.fillText(c.fitted[0], 2, 22)
      ctx.font = SUB_FONT
      if (!c.fitted[1]) c.fitted[1] = this.fit(ctx, c.sub, CARD_W - 4) || " "
      ctx.fillStyle = this.ink.faint
      ctx.fillText(c.fitted[1], 2, 40)
      this.mountText(id, c, cv.transferToImageBitmap(), scale, now)
    }
    this.textAllowance -= performance.now() - started
  }

  private mountText(id: string, c: Card, bitmap: ImageBitmap, scale: number, now: number) {
    if (!c.tbox) {
      c.tbox = new Container()
      this.textLayer.addChild(c.tbox)
      if (c.flag) c.tbox.addChild(this.flagSprite(c.flag))
      if (c.badge) c.tbox.addChild((c.badgeSprite = this.flagSprite(c.badge, true)))
    }
    const layer = this.layerFrom(bitmap, scale, now)
    c.tbox.addChild(layer.sprite)
    this.drop(c.textNext)
    c.textNext = null
    if (!c.text || this.still) {
      // nothing to fade over: the text layer as a whole fades with the zoom
      layer.from = 0
      this.drop(c.text)
      c.text = layer
    } else {
      c.textNext = layer
      layer.sprite.alpha = 0
      this.fading.add(id)
    }
    this.layoutText(c)
    this.transform(c)
    this.dirty = true
  }

  private layoutText(c: Card) {
    const k = c.w / CARD_W
    for (const l of [c.text, c.textNext]) {
      if (!l) continue
      l.sprite.position.set(0, c.w * c.ratio)
      l.sprite.setSize(c.w, META_H * k)
    }
  }

  // "Partial", "Blocked" and "N pages": one texture per word and side, shared by every card that
  // carries it. The one on the right also has the icon of two overlapping squares.
  private flagSprite(label: string, right = false) {
    const key = `${right ? "right" : "left"} ${label}`
    let f = this.flags.get(key)
    if (!f) {
      const probe = new OffscreenCanvas(1, 1).getContext("2d", SOFTWARE)!
      probe.font = FLAG_FONT
      const icon = right ? 15 : 0
      const w = Math.ceil(probe.measureText(label).width) + 14 + icon
      const h = 20.5
      const cv = new OffscreenCanvas(Math.ceil(w * FLAG_SCALE), Math.ceil(h * FLAG_SCALE))
      const ctx = cv.getContext("2d", SOFTWARE)!
      ctx.setTransform(FLAG_SCALE, 0, 0, FLAG_SCALE, 0, 0)
      ctx.fillStyle = "rgba(20, 20, 20, 0.86)"
      ctx.beginPath()
      ctx.roundRect(0, 0, w, h, 4)
      ctx.fill()
      ctx.font = FLAG_FONT
      ctx.fillStyle = this.ink.text
      ctx.textBaseline = "alphabetic"
      ctx.fillText(label, 7 + icon, 14.3)
      if (right) {
        // 11 px: the front square, and the two edges of the one behind it that show
        ctx.strokeStyle = this.ink.text
        ctx.lineWidth = 1.2
        ctx.lineJoin = "round"
        ctx.lineCap = "round"
        ctx.beginPath()
        ctx.roundRect(7.6, 8.1, 7, 7, 1.5)
        ctx.moveTo(10.4, 5.4)
        ctx.lineTo(16, 5.4)
        ctx.quadraticCurveTo(17.4, 5.4, 17.4, 6.8)
        ctx.lineTo(17.4, 12.4)
        ctx.stroke()
      }
      const source = new ImageSource({ resource: cv.transferToImageBitmap(), autoGenerateMipmaps: true, scaleMode: "linear", mipmapFilter: "linear", alphaMode: "premultiplied-alpha" })
      this.flags.set(key, (f = { texture: new Texture({ source }), w, h }))
    }
    const sprite = new Sprite(f.texture)
    sprite.position.set(right ? CARD_W - 8 - f.w : 8, 8)
    sprite.setSize(f.w, f.h)
    return sprite
  }

  // ---------- frame ----------

  /** Draws if anything changed. Returns true while there is more to do next frame. */
  render(now: number) {
    if (!this.renderer) return false
    const t0 = performance.now()
    const dt = Math.min(100, this.lastFrame ? now - this.lastFrame : 16)
    this.lastFrame = now
    this.uploadAllowance = Math.min(UPLOAD_BURST, this.uploadAllowance + (UPLOAD_PIXELS_PER_S * dt) / 1000)
    this.textAllowance = Math.min(TEXT_BURST_MS, this.textAllowance + TEXT_SHARE * dt)
    const before = this.arrived.length
    if (this.arrived.length) this.mountArrived(now)
    if (this.textQueue.length && this.fontsReady && this.textAllowance > 0) this.drawTexts(now)
    this.timing = { mount: performance.now() - t0, mounted: before - this.arrived.length, render: 0 }
    for (const id of this.fading) {
      const c = this.cards.get(id)
      let busy = false
      for (const l of c ? [c.bottom, c.next, c.textNext] : []) {
        if (!l || !l.from) continue
        const t = Math.min(1, (now - l.from) / FADE_MS)
        l.sprite.alpha = 1 - (1 - t) * (1 - t)
        if (t >= 1) l.from = 0
        else busy = true
      }
      if (!busy) {
        this.fading.delete(id)
        if (c) this.settle(id, c)
      }
      this.dirty = true
    }
    this.step(now)
    if (this.dirty) {
      const t2 = performance.now()
      this.renderer.render(this.stage)
      this.timing.render = performance.now() - t2
      this.dirty = false
    }
    return this.tweens.size > 0 || this.fading.size > 0 || this.arrived.length > 0 || (this.textQueue.length > 0 && this.fontsReady)
  }

  // ---------- press, and leaving ----------

  /** Shrinks a card while it is held down, and lets it back. */
  press(id: string, down: boolean) {
    const c = this.cards.get(id)
    if (!c || this.still) return
    this.animate(id, c, down ? PRESS_SCALE : 1, 1, down ? 120 : 160)
  }

  /** A card that is gone fades and shrinks where it stood, while its neighbours close the gap. */
  leave(id: string) {
    const c = this.cards.get(id)
    if (!c) return
    const ghost = `gone:${this.nextKey++}`
    this.cards.delete(id)
    this.cards.set(ghost, c)
    this.fading.delete(id)
    this.tweens.delete(id)
    this.animate(ghost, c, this.still ? c.k : 0.95, 0, 120, () => this.remove(ghost))
  }

  /** Fades a card out where it is. */
  fade(id: string, ms: number) {
    const c = this.cards.get(id)
    if (c) this.animate(id, c, c.k, 0, ms)
  }

  /** A card arrives where it stands: from a little smaller and unseen, after a wait. */
  enter(id: string, ms: number, delay: number) {
    const c = this.cards.get(id)
    if (!c) return
    c.k = 0.96
    c.box.alpha = 0
    this.transform(c)
    this.animate(id, c, 1, 1, ms, undefined, delay)
    this.dirty = true
  }

  /** How large a card is drawn, as a share of its own size. */
  scaleOf(id: string) {
    return this.cards.get(id)?.k ?? 1
  }

  has(id: string) {
    return this.cards.has(id)
  }

  private animate(id: string, c: Card, k: number, alpha: number, ms: number, done?: () => void, delay = 0) {
    this.tweens.set(id, { k0: c.k, k1: k, a0: c.box.alpha, a1: alpha, start: performance.now() + delay, ms, done })
    this.wake()
  }

  // shrinks toward the middle of the picture
  private transform(c: Card) {
    if (this.snap && c.rest && c.k === 1 && c.w) {
      const px = this.z * (window.devicePixelRatio || 1)
      const on = (v: number) => Math.round(v * px) / px
      const h = c.w * c.ratio
      const x = on(c.x)
      const y = on(c.y)
      const bottom = on(c.y + h)
      c.box.position.set(x, y)
      c.box.scale.set((on(c.x + c.w) - x) / c.w, (bottom - y) / h)
      if (c.tbox) {
        c.tbox.position.set(x, bottom - h)
        c.tbox.scale.set(1)
        c.tbox.alpha = c.box.alpha
      }
      return
    }
    const x = c.x + (c.w * (1 - c.k)) / 2
    const y = c.y + (c.w * c.ratio * (1 - c.k)) / 2
    for (const box of [c.box, c.tbox]) {
      if (!box) continue
      box.position.set(x, y)
      box.scale.set(c.k)
      box.alpha = c.box.alpha
    }
  }

  private step(now: number) {
    for (const [id, t] of this.tweens) {
      const c = this.cards.get(id)
      if (!c) {
        this.tweens.delete(id)
        continue
      }
      const p = Math.min(1, Math.max(0, (now - t.start) / t.ms))
      const e = 1 - (1 - p) ** 4
      c.k = t.k0 + (t.k1 - t.k0) * e
      c.box.alpha = t.a0 + (t.a1 - t.a0) * e
      this.transform(c)
      this.dirty = true
      if (p < 1) continue
      this.tweens.delete(id)
      t.done?.()
    }
  }
}
