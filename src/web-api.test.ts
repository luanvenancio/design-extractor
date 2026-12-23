import { afterEach, describe, expect, it } from "bun:test";
import { findSitePages } from "../web/src/lib/api";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});
const answer = (respond: () => Promise<Response>) => {
  globalThis.fetch = (() => respond()) as unknown as typeof fetch;
};

describe("findSitePages", () => {
  it("says the menu could not be read when the request itself fails", async () => {
    answer(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(findSitePages("c1")).rejects.toThrow("Could not read the site's menu");
  });

  it("passes on what the library said", async () => {
    answer(async () => Response.json({ error: "Could not read the site's menu" }, { status: 502 }));
    await expect(findSitePages("c1")).rejects.toThrow("Could not read the site's menu");
  });

  it("says the menu could not be read when an answer has no reason in it", async () => {
    answer(async () => new Response("Bad gateway", { status: 504 }));
    await expect(findSitePages("c1")).rejects.toThrow("Could not read the site's menu");
  });

  it("returns the pages", async () => {
    const pages = { links: "read", saved: [], candidates: [{ url: "https://a.dev/b", label: "B" }] };
    answer(async () => Response.json(pages));
    expect(await findSitePages("c1")).toEqual(pages as never);
  });
});
