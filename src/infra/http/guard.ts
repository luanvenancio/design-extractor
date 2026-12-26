/** Names this machine has for itself; what a page elsewhere can neither claim nor be. */
const HERE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * Whether a request may be answered. The API has no login, so any web page open in the person's browser
 * could otherwise use it:
 *  - a page of another site sends its own Origin, which is then not the address it is asking
 *  - a site that points its own name at this machine (DNS rebinding) asks for that name, which is not ours
 * Programs (the MCP server, the command line) send no Origin and are let in. With `open`, the server was
 * started for the whole network and any name is accepted.
 */
export const mayAsk = (headers: Headers, open: boolean): boolean => {
  const host = headers.get("host");
  if (!host || (!open && !HERE.test(host))) return false;
  const origin = headers.get("origin");
  if (origin === null) return headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false; // "null": a sandboxed page or a file
  }
};

/** The server listens to more than this machine. */
export const listensToAll = (hostname: string) => !["127.0.0.1", "localhost", "::1"].includes(hostname);
