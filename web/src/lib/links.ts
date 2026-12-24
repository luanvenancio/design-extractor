/** How many links the server takes in one request. */
const MAX_LINKS_PER_REQUEST = 20

export type Added = { jobs: { jobId: string; url: string }[]; rejected: string[]; capped: string[] }
export type CaptureAnswer = Added & { ok: boolean; error?: string }

/**
 * Sends any number of links, a request at a time, and joins the answers. A refused request does
 * not stop the others; a server that stops answering does. Throws only when nothing was added.
 */
export async function inBatches(urls: string[], send: (batch: string[]) => Promise<CaptureAnswer>): Promise<Added & { error?: string | undefined }> {
  const added: Added = { jobs: [], rejected: [], capped: [] }
  let error: string | undefined
  for (let i = 0; i < urls.length; i += MAX_LINKS_PER_REQUEST) {
    let answer: CaptureAnswer
    try {
      answer = await send(urls.slice(i, i + MAX_LINKS_PER_REQUEST))
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e)
      error = added.jobs.length ? `Only ${added.jobs.length} of ${urls.length} links were added: ${why}` : why
      break
    }
    added.jobs.push(...answer.jobs)
    added.rejected.push(...answer.rejected)
    added.capped.push(...answer.capped)
    if (!answer.ok) error ??= answer.error
  }
  if (error && !added.jobs.length) throw new Error(error)
  return { ...added, error }
}

/** Why a dropped or pasted file is not taken. */
export const fileRefusal = (names: string[], verb: "Paste" | "Drop") =>
  names.some((n) => /\.html?$/i.test(n))
    ? "Bookmarks files cannot be imported here yet. In a terminal, run: bun run import <file.html>"
    : `Images and videos cannot be added yet. ${verb} a link instead.`

/** What a card calls a page that has no title yet: the host, and the path when it is not the front page. */
export function addressOf(url: string): string {
  let at: URL
  try {
    at = new URL(url)
  } catch {
    return url
  }
  let path = at.pathname.replace(/\/+$/, "")
  try {
    path = decodeURI(path)
  } catch {
    // shown as it was written
  }
  return readableHost(at.hostname.replace(/^www[.]/, "")) + path
}

/**
 * An international host as its owner writes it ("münchen.de", not "xn--mnchen-3ya.de"), for showing
 * only. One that mixes Latin with another alphabet stays encoded: it could pass for another site.
 */
export const readableHost = (host: string) =>
  host
    .split(".")
    .map((label) => {
      if (!label.startsWith("xn--")) return label
      const read = punycode(label.slice(4))
      return read === null || (/\p{Script=Latin}/u.test(read) && /(?!\p{Script=Latin})\p{L}/u.test(read)) ? label : read
    })
    .join(".")

/** RFC 3492, decoding only. Null when the text is not punycode. */
function punycode(input: string): string | null {
  const dash = input.lastIndexOf("-")
  const out = Array.from(input.slice(0, Math.max(dash, 0)), (c) => c.codePointAt(0)!)
  let n = 128
  let i = 0
  let bias = 72
  for (let at = dash + 1; at < input.length; ) {
    const from = i
    for (let w = 1, k = 36; ; k += 36) {
      const c = input.charCodeAt(at++)
      const digit = c >= 48 && c <= 57 ? c - 22 : c >= 97 && c <= 122 ? c - 97 : 36
      if (digit >= 36) return null
      i += digit * w
      const t = Math.min(26, Math.max(1, k - bias))
      if (digit < t) break
      w *= 36 - t
    }
    const length = out.length + 1
    let delta = Math.floor((i - from) / (from ? 2 : 700))
    delta += Math.floor(delta / length)
    let k = 0
    for (; delta > 455; k += 36) delta = Math.floor(delta / 35)
    bias = k + Math.floor((36 * delta) / (delta + 38))
    n += Math.floor(i / length)
    i %= length
    if (n > 0x10ffff) return null
    out.splice(i++, 0, n)
  }
  return String.fromCodePoint(...out)
}
