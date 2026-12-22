import { describe, expect, it } from "bun:test";
import { siteKey } from "./site";

describe("siteKey", () => {
  it.each([
    ["https://docs.acme.dev/a", "acme.dev"],
    ["https://www.acme.dev", "acme.dev"],
    ["https://shop.acme.co.uk", "acme.co.uk"],
    ["https://a.github.io/x", "a.github.io"],
    ["https://b.vercel.app", "b.vercel.app"],
    ["http://localhost:4000/x", "localhost:4000"],
    ["http://192.168.0.4:80", "192.168.0.4"],
    ["https://xn--bcher-kva.example.com", "example.com"],
    ["not an address", "not an address"],
    ["file:///C:/pages/a.html", "file:///C:/pages/a.html"],
    ["mailto:a@acme.dev", "mailto:a@acme.dev"],
  ])("%s is on %s", (url, key) => expect(siteKey(url)).toBe(key));
});
