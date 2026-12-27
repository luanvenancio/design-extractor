const TRACKING = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_eid|mc_cid|igshid|ref_src)$/i;

/**
 * A tab's address as the library writes it (src/core/logic/url.ts; address.test.ts holds the two together),
 * so a page saved before is recognised. Null for what is not a web page.
 */
export const keyOf = (raw) => {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
  url.hostname = url.hostname.replace(/^www\./i, "");
  for (const name of [...url.searchParams.keys()]) if (TRACKING.test(name)) url.searchParams.delete(name);
  const query = url.searchParams.toString();
  return `${url.protocol}//${url.host}${url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : ""}${query ? `?${query}` : ""}`;
};
