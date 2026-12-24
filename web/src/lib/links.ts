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
  return at.hostname.replace(/^www\./, "") + path
}
