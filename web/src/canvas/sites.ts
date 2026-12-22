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
