import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import manifest from "../../../extension/manifest.json";
import { listensToAll, mayAsk } from "./guard";

const ask = (headers: Record<string, string>, open = false, method = "GET", path = "/api/captures") =>
  mayAsk({ headers: new Headers(headers), method, url: `http://localhost:3000${path}` }, open);
/** The id a browser gives an extension: its key's hash, written with the letters a to p. */
const extension = `chrome-extension://${[...createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32)]
  .map((c) => String.fromCharCode(97 + parseInt(c, 16)))
  .join("")}`;

describe("who may use the API", () => {
  it("answers its own page and programs on this machine", () => {
    expect(ask({ host: "localhost:3000", origin: "http://localhost:3000" })).toBe(true);
    expect(ask({ host: "127.0.0.1:3000" })).toBe(true);
    expect(ask({ host: "[::1]:3000", "sec-fetch-site": "same-origin" })).toBe(true);
  });

  it("refuses a page of another site", () => {
    expect(ask({ host: "localhost:3000", origin: "https://evil.example" })).toBe(false);
    expect(ask({ host: "localhost:3000", origin: "null" })).toBe(false);
    expect(ask({ host: "localhost:3000", "sec-fetch-site": "cross-site" })).toBe(false);
  });

  it("refuses another page on this machine", () => {
    expect(ask({ host: "localhost:3000", origin: "http://localhost:8080" })).toBe(false);
  });

  it("refuses a name that was pointed at this machine", () => {
    expect(ask({ host: "evil.example:3000", origin: "http://evil.example:3000" })).toBe(false);
    expect(ask({ host: "localhost.evil.example" })).toBe(false);
  });

  it("lets the browser extension hand over pages and listen, and nothing else", () => {
    const headers = { host: "127.0.0.1:3000", origin: extension };
    expect(ask(headers, false, "POST")).toBe(true);
    expect(ask(headers, false, "GET", "/ws")).toBe(true);
    expect(ask(headers, false, "DELETE", "/api/captures/1")).toBe(false);
    expect(ask(headers, false, "POST", "/api/sets")).toBe(false);
    expect(ask({ ...headers, host: "evil.example:3000" }, false, "POST")).toBe(false);
    expect(ask({ ...headers, origin: "chrome-extension://abcdefghijklmnopabcdefghijklmnop" }, false, "POST")).toBe(false);
  });

  it("accepts any name when the server was opened to the network, but still not other sites", () => {
    expect(ask({ host: "studio.local:3000", origin: "http://studio.local:3000" }, true)).toBe(true);
    expect(ask({ host: "studio.local:3000", origin: "https://evil.example" }, true)).toBe(false);
    expect([listensToAll("127.0.0.1"), listensToAll("0.0.0.0")]).toEqual([false, true]);
  });
});
