const TRACKING_PARAM = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_eid|mc_cid|igshid|ref_src)$/i;

/** A host with a dot (names and IP addresses both have one), or localhost. Single words are not addresses. */
const plausibleHost = (hostname: string) => hostname.includes(".") || hostname === "localhost";

/**
 * The address a capture is grouped by (ADR-6): no scheme noise, no `www.`,
 * no tracking parameters, no fragment, no trailing slash. Returns null when
 * the text cannot be an http(s) address at all.
 *
 * A bare host such as "linear.app" is read as https, because that is what
 * people paste.
 */
export const normalizeUrl = (raw: string): string | null => {
  const text = raw.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname.includes(".") && url.hostname !== "localhost" && !/^[\d.]+$/.test(url.hostname)) return null;

  url.hash = "";
  url.hostname = url.hostname.replace(/^www\./i, "");
  for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "";
  const query = url.searchParams.toString();
  return `${url.protocol}//${url.host}${pathname}${query ? `?${query}` : ""}`;
};

/** What the person asked for, made loadable but otherwise untouched. */
export const requestedUrl = (raw: string): string | null => {
  const text = raw.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    return (url.protocol === "http:" || url.protocol === "https:") && plausibleHost(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
};
