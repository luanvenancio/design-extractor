import { getDomain } from "tldts";

/**
 * What a site's pages are grouped by: the registrable domain, with shared hosts
 * (github.io, vercel.app) keeping their tenants apart. IP addresses and localhost
 * have no domain, so host and port stand in; anything else, an address with no host included, comes back unchanged.
 */
export const siteKey = (address: string): string => {
  if (!URL.canParse(address)) return address;
  const url = new URL(address);
  return getDomain(url.hostname, { allowPrivateDomains: true }) ?? (url.host || address);
};
