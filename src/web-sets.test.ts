import { describe, expect, it } from "bun:test";
import type { Capture, Item } from "../web/src/lib/api";
import { pageTypeSets, savedOnly, suggestPages, type SetView } from "../web/src/lib/set-ideas";
import { send } from "../web/src/lib/sets-api";

const cap = (id: string, over: Partial<Capture> = {}): Capture => ({
  kind: "capture", id, url: `https://${id}.example`, title: id, capturedAt: 1, status: "complete", pageType: null,
  width: 1280, height: 2000, scale: 1, versions: 1, site: `${id}.example`, pages: 1, firstCapturedAt: 1, ...over,
});
const set = (name: string, members: Capture[]): SetView => ({ id: "s", name, urls: members.map((c) => c.url), createdAt: 1, archived: false });

describe("page types as sets", () => {
  it("makes one read-only set per type that has pages, leaving out blocked pages and unclassified ones", () => {
    const items: Item[] = [
      cap("a", { pageType: "docs" }), cap("b", { pageType: "saas" }), cap("c", { pageType: "docs", status: "blocked" }),
      cap("d", { pageType: "other" }), cap("e"),
      { kind: "failure", id: "f", url: "https://f.example", site: "f.example", attemptedAt: 1, errorType: "x", reason: "x" },
    ];
    expect(pageTypeSets(items).map((s) => [s.id, s.name, s.auto, s.urls])).toEqual([
      ["auto:saas", "SaaS landing", true, ["https://b.example"]],
      ["auto:docs", "Docs", true, ["https://a.example"]],
    ]);
  });
});

describe("suggestions for a set", () => {
  const mine = cap("m", { site: "acme.dev", pageType: "docs" });

  it("offers pages of a member's site first, then of the kind the set is about, three at most", () => {
    const all = [mine, cap("d1", { pageType: "docs" }), cap("same", { site: "acme.dev" }), cap("d2", { pageType: "docs" }), cap("d3", { pageType: "docs" })];
    expect(suggestPages(set("Things", [mine]), all)).toEqual([
      { id: "same", why: "Also on acme.dev" },
      { id: "d1", why: "Docs page" },
      { id: "d2", why: "Docs page" },
    ]);
  });

  it("reads the kind from the name before the members", () => {
    const all = [mine, cap("p", { pageType: "portfolio" }), cap("d", { pageType: "docs" })];
    expect(suggestPages(set("Portfolio ideas", [mine]), all).map((s) => s.id)).toEqual(["p"]);
  });

  it("never offers a title twice, a blocked page or a member", () => {
    const all = [mine, cap("a", { pageType: "docs", title: "m" }), cap("b", { pageType: "docs", title: "T" }), cap("c", { pageType: "docs", title: "T" }), cap("x", { pageType: "docs", status: "blocked" })];
    expect(suggestPages(set("Docs", [mine]), all).map((s) => s.id)).toEqual(["b"]);
  });

  it("offers nothing without a reason", () => {
    const all = [cap("a", { pageType: "docs" }), cap("b", { pageType: "saas" })];
    expect(suggestPages(set("Atlas", []), all)).toEqual([]);
  });
});

describe("a page whose captures were deleted", () => {
  it("is not counted, and counts again once captured again", () => {
    const [a, b] = [cap("a"), cap("b")];
    const both = set("S", [a, b]);
    expect(savedOnly([both], [a])[0]!.urls).toEqual([a.url]);
    expect(savedOnly([both], [a, b])[0]!.urls).toEqual([a.url, b.url]);
  });
});

describe("sending a change", () => {
  it("asks to outlive the page only when the browser allows the body", async () => {
    const real = globalThis.fetch;
    const kept: unknown[] = [];
    globalThis.fetch = ((_: string, init: RequestInit) => (kept.push(init.keepalive), Promise.resolve(new Response(null, { status: 204 })))) as unknown as typeof fetch;
    await send("PUT", "/s/pages", { add: ["https://a.example"] });
    await send("PUT", "/s/pages", { add: Array.from({ length: 2000 }, (_, i) => `https://a.example/a-long-enough-address/${i}`) });
    globalThis.fetch = real;
    expect(kept).toEqual([true, false]);
  });
});
