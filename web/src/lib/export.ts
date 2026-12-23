// Clipboard, download and zip for "Send to AI". The texts themselves come from the server
// (GET /api/captures/:id/brief), so the panel and the MCP server say the same thing.
import { fetchBrief, hostOf, imageBase, screenshotUrl, type CaptureDetail } from "./api"

/** A refusal's body must not be saved or copied as though it were the picture. */
async function picture(url: string) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`The library answered ${res.status}`)
  return res
}

/** The top of the page as a PNG, the one picture format every clipboard takes. */
export async function screenshotPng(c: { id: string }) {
  const res = await picture(`${imageBase(c.id)}?w=1280`)
  const bitmap = await createImageBitmap(await res.blob())
  const canvas = document.createElement("canvas")
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0)
  return new Promise<Blob>((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("no picture"))), "image/png"))
}

export function save(name: string, data: Blob | string) {
  const url = URL.createObjectURL(typeof data === "string" ? new Blob([data], { type: "text/plain" }) : data)
  const a = Object.assign(document.createElement("a"), { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export type BundleFile = { name: string; what: string; data: () => Promise<Uint8Array> }
const text = (get: () => Promise<string>) => async () => new TextEncoder().encode(await get())

export function bundleFiles(c: CaptureDetail): BundleFile[] {
  return [
    { name: "DESIGN.md", what: "Style guide for a coding agent to follow", data: text(() => fetchBrief(c.id, "design")) },
    { name: "tokens.css", what: "Colours, fonts and widths as CSS variables", data: text(() => fetchBrief(c.id, "tokens")) },
    { name: "prompt.md", what: "The prompt, to paste or edit", data: text(() => fetchBrief(c.id, "prompt-build", "none")) },
    { name: "capture.json", what: "Every measured value", data: text(() => fetchBrief(c.id, "record")) },
    { name: "screenshot.jpg", what: `The whole page, ${c.screenshot.width.toLocaleString("en-US")} × ${c.screenshot.height.toLocaleString("en-US")} px`, data: async () => new Uint8Array(await (await picture(screenshotUrl(c.id))).arrayBuffer()) },
  ]
}
export const bundleName = (c: { url: string }) => `${hostOf(c.url).replace(/[^a-z0-9.-]+/gi, "-")}-design.zip`

// A zip with the files stored as they are (no compression): the screenshot is already a JPEG,
// and the rest is a few kilobytes of text. Small enough to write by hand, so no library.
const CRC = (() => {
  const t = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[i] = c >>> 0
  }
  return t
})()
function crc32(data: Uint8Array) {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
export async function zip(files: BundleFile[]) {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  const now = new Date()
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  for (const f of files) {
    const name = new TextEncoder().encode(f.name)
    const data = await f.data()
    const crc = crc32(data)
    const head = (sig: number, extra: number[]) => {
      const b = new DataView(new ArrayBuffer(sig === 0x04034b50 ? 30 : 46))
      let p = 0
      const u16 = (v: number) => (b.setUint16(p, v, true), (p += 2))
      const u32 = (v: number) => (b.setUint32(p, v, true), (p += 4))
      u32(sig)
      if (sig !== 0x04034b50) u16(20)
      u16(20), u16(0x0800), u16(0), u16(time), u16(date), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0)
      for (const v of extra) v === -1 ? u32(offset) : v === -2 ? u32(0) : u16(v)
      return new Uint8Array(b.buffer)
    }
    const local = head(0x04034b50, [])
    central.push(head(0x02014b50, [0, 0, 0, -2, -1]), name)
    parts.push(local, name, data)
    offset += local.length + name.length + data.length
  }
  const size = central.reduce((s, b) => s + b.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type: "application/zip" })
}
