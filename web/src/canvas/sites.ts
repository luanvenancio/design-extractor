// The canvas order keeps the pages of one site next to each other.

/**
 * Members of a site sit together where its first member that is not `fresh` is (else its first
 * member), lowest rank first. Cards without a site keep their order among themselves.
 */
export function gatherSites(order: readonly string[], siteOf: (id: string) => string | undefined, rankOf: (id: string) => number, fresh: ReadonlySet<string>): string[] {
  const sites = new Map<string, string[]>()
  for (const id of order) {
    const site = siteOf(id)
    if (site === undefined) continue
    const members = sites.get(site)
    if (members) members.push(id)
    else sites.set(site, [id])
  }
  // where each site goes, and what goes there
  const at = new Map<string, string[]>()
  for (const members of sites.values()) {
    const anchor = members.find((id) => !fresh.has(id)) ?? members[0]!
    // compared, not subtracted: Infinity - Infinity is not a number
    at.set(anchor, [...members].sort((a, b) => (rankOf(a) === rankOf(b) ? 0 : rankOf(a) - rankOf(b))))
  }
  return order.flatMap((id) => at.get(id) ?? (siteOf(id) === undefined ? [id] : []))
}

/** Gives each job not seen before the next number. `newestFirst` is the order the library hook holds them in. */
export function noteJobs(seq: Map<string, number>, newestFirst: readonly string[]): void {
  for (let i = newestFirst.length - 1; i >= 0; i--) if (!seq.has(newestFirst[i]!)) seq.set(newestFirst[i]!, seq.size)
}

/** A capture still being made ranks after every saved card (their ranks are times), in the order it was submitted. */
export const pendingRank = (seq: ReadonlyMap<string, number>, jobId: string): number => 1e15 + seq.get(jobId)!

/**
 * The added cards that must not decide where their site is. None while the order holds only jobs:
 * the saved cards are then arriving for the first time, though jobs were there before them.
 */
export function freshIds(have: Iterable<string>, added: readonly string[]): Set<string> {
  for (const id of have) if (!id.startsWith("job:")) return new Set(added)
  return new Set()
}

/** The first card of each site, which speaks for it: it carries the count of the site's pages. */
export function leadsOf(order: readonly string[], siteOf: (id: string) => string | undefined): Set<string> {
  const seen = new Map<string, string>()
  for (const id of order) {
    const site = siteOf(id)
    if (site !== undefined && !seen.has(site)) seen.set(site, id)
  }
  return new Set(seen.values())
}
