// Fetches and decodes card pictures away from the main thread, so a
// picture arriving never costs the canvas a frame. Its rounded corners and the line inside its
// edge are drawn by the GPU, at the size the card has on screen (see gpu.ts).

type Load = { type: "load"; key: number; url: string }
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
    const { width, height } = raw
    const strips: ImageBitmap[] = []
    if (width * height <= STRIP_PIXELS * 1.5) strips.push(raw)
    else {
      const rows = Math.max(16, Math.floor(STRIP_PIXELS / width))
      for (let y = 0; y < height; y += rows) strips.push(await createImageBitmap(raw, 0, y, width, Math.min(rows, height - y)))
      raw.close()
    }
    if (ac.signal.aborted) return strips.forEach((b) => b.close())
    ;(self as unknown as Worker).postMessage({ key: m.key, width, height, strips }, strips)
  } catch (err) {
    if (!ac.signal.aborted) (self as unknown as Worker).postMessage({ key: m.key, error: String(err) })
  } finally {
    running.delete(m.key)
  }
}
