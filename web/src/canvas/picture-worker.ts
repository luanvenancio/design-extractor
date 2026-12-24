// Fetches and decodes card pictures away from the main thread, so a
// picture arriving never costs the canvas a frame. The hairline is drawn here, once; the canvas
// rounds the corners (see gpu.ts).

/** edge is a share of the picture width: the card's 1 px hairline */
type Load = { type: "load"; key: number; url: string; edge: number }
type Cancel = { type: "cancel"; key: number }

// Handing decoded pixels to the GPU costs about 5 ms per million of them (measured), and that
// time is taken from the frames being drawn. So a large picture is cut into strips here and
// the canvas uploads them a few per frame; nothing is shown until the last one is in.
const STRIP_PIXELS = 300_000

const running = new Map<number, AbortController>()

self.onmessage = async (e: MessageEvent<Load | Cancel>) => {
  const m = e.data
  if (m.type === "cancel") {
    running.get(m.key)?.abort()
    running.delete(m.key)
    return
  }
  const ac = new AbortController()
  running.set(m.key, ac)
  try {
    const res = await fetch(m.url, { signal: ac.signal })
    if (!res.ok) throw new Error(`The picture answered ${res.status}`)
    const raw = await createImageBitmap(await res.blob())
    if (ac.signal.aborted) return raw.close()
    const canvas = new OffscreenCanvas(raw.width, raw.height)
    const ctx = canvas.getContext("2d")!
    ctx.drawImage(raw, 0, 0)
    // the hairline that keeps near-black and near-white screenshots from losing their edge
    ctx.lineWidth = raw.width * m.edge
    ctx.strokeStyle = "rgba(255, 255, 255, 0.07)"
    ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, raw.width - ctx.lineWidth, raw.height - ctx.lineWidth)
    const { width, height } = raw
    raw.close()
    const strips: ImageBitmap[] = []
    if (width * height <= STRIP_PIXELS * 1.5) strips.push(canvas.transferToImageBitmap())
    else {
      const rows = Math.max(16, Math.floor(STRIP_PIXELS / width))
      for (let y = 0; y < height; y += rows) strips.push(await createImageBitmap(canvas, 0, y, width, Math.min(rows, height - y)))
    }
    if (ac.signal.aborted) return strips.forEach((b) => b.close())
    ;(self as unknown as Worker).postMessage({ key: m.key, width, height, strips }, strips)
  } catch (err) {
    if (!ac.signal.aborted) (self as unknown as Worker).postMessage({ key: m.key, error: String(err) })
  } finally {
    running.delete(m.key)
  }
}
