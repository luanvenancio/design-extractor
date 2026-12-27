/** Names this machine has for itself; what a page elsewhere can neither claim nor be. */
const HERE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * The browser extension (extension/), by the id its manifest's key gives it. A copy from a store gets
 * another id, which is added here.
 */
const EXTENSIONS = new Set(["chrome-extension://nmmlencffkfpinklifpodmlnenlacamk"]);
/** All it may do beyond reading: hand over a page, and hear how that goes. */
const EXTENSION_MAY = new Set(["POST /api/captures", "GET /ws"]);

/**
 * Whether a request may be answered. The API has no login, so any web page open in the person's browser
 * could otherwise use it:
 *  - a page of another site sends its own Origin, which is then not the address it is asking
 *  - a site that points its own name at this machine (DNS rebinding) asks for that name, which is not ours
 * Programs (the MCP server, the command line) send no Origin and are let in. With `open`, the server was
 * started for the whole network and any name is accepted.
 */
export const mayAsk = ({ headers, method, url }: Pick<Request, "headers" | "method" | "url">, open: boolean): boolean => {
  const host = headers.get("host");
  if (!host || (!open && !HERE.test(host))) return false;
  const origin = headers.get("origin");
  if (origin === null) return headers.get("sec-fetch-site") !== "cross-site";
  if (EXTENSIONS.has(origin)) return EXTENSION_MAY.has(`${method} ${new URL(url).pathname}`);
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false; // "null": a sandboxed page or a file
  }
};

/** The server listens to more than this machine. */
export const listensToAll = (hostname: string) => !["127.0.0.1", "localhost", "::1"].includes(hostname);
