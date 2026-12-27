import { expect, it } from "bun:test";
import { normalizeUrl } from "@core/logic/url";
import { keyOf } from "./address.js";

it("writes an address the way the library does", () => {
  for (const url of [
    "https://www.linear.app/",
    "https://linear.app/features/?utm_source=x&tab=2#top",
    "https://example.com/a//?fbclid=1",
    "https://example.com:8443/caf%C3%A9?q=a+b&q=c%20d",
    "http://localhost:5173/x/",
    "http://127.0.0.1:3000",
    "http://intranet/page",
    "chrome://extensions",
    "file:///C:/page.html",
    "about:blank",
  ])
    expect(keyOf(url)).toBe(normalizeUrl(url));
});
