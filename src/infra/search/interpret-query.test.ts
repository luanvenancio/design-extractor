import { Effect } from "effect";
import { describe, expect, it } from "bun:test";
import { openDatabase } from "@infra/sqlite/db";
import { makeSearchLibrary } from "@app/usecases/search-library.usecase";
import { interpretQuery, knownFontWords } from "./interpret-query";
import { hexToHsl, COLOR_RULES } from "./palette-match";
import { indexCapture } from "./reprocess";

const ctx = {
  knownFonts: knownFontWords(["Inter Variable", "Mona Sans", "NotionInter", "Georgia"]),
  isSiteWord: (w: string) => w === "notion",
};

describe("interpretQuery", () => {
  it("turns facet words into filters and keeps the rest as text", () => {
    const i = interpretQuery("dark minimalist saas landing", ctx);
    expect(i.bucket).toBe("dark");
    expect(i.pageType).toBe("saas");
    expect(i.text).toBe("minimalist landing");
    expect(i.rules).toEqual(['"dark" -> colour bucket dark', '"saas" -> page type saas']);
  });

  it("reads font styles, including sans-serif written two ways", () => {
    expect(interpretQuery("serif", ctx).fontStyle).toBe("serif");
    expect(interpretQuery("sans-serif", ctx).fontStyle).toBe("sans");
    expect(interpretQuery("sans serif blog", ctx)).toMatchObject({ fontStyle: "sans", pageType: "editorial", text: "" });
  });

  it("reads colour names and hex values as palette terms", () => {
    expect(interpretQuery("purple", ctx).colors).toEqual([{ kind: "name", name: "purple" }]);
    expect(interpretQuery("violet", ctx).colors).toEqual([{ kind: "name", name: "purple" }]);
    expect(interpretQuery("#3b82f6 hero", ctx)).toMatchObject({ colors: [{ kind: "hex", hex: "#3b82f6" }], text: "hero" });
  });

  it("does not read \"white space\" as a colour", () => {
    expect(interpretQuery("lots of white space", ctx)).toMatchObject({ colors: [], text: "lots of white space" });
    expect(interpretQuery("white", ctx).colors).toEqual([{ kind: "name", name: "white" }]);
  });

  it("reads a font the library uses, but not a word that starts an address, nor a generic word", () => {
    expect(interpretQuery("inter", ctx).fonts).toEqual([["inter"]]);
    expect(interpretQuery("mona sans", ctx).fonts).toEqual([["mona", "sans"]]);
    expect(interpretQuery("notion", ctx)).toMatchObject({ fonts: [], text: "notion" });
    expect(interpretQuery("variable", ctx)).toMatchObject({ fonts: [], text: "variable" });
    expect(interpretQuery("helvetica", ctx)).toMatchObject({ fonts: [], text: "helvetica" });
  });

  it("asks for block pages with the word blocked", () => {
    expect(interpretQuery("blocked", ctx)).toMatchObject({ includeBlocked: true, text: "" });
    expect(interpretQuery("stripe", ctx).includeBlocked).toBe(false);
  });

  it("only the first page type word is a filter", () => {
    const i = interpretQuery("docs store", ctx);
    expect(i.pageType).toBe("docs");
    expect(i.text).toBe("store");
  });
});

describe("colour rules", () => {
  it("place well-known colours in the right name", () => {
    const is = (name: string, hex: string) => COLOR_RULES[name]!.test(hexToHsl(hex)!);
    expect(is("blue", "#3b82f6")).toBe(true);
    expect(is("purple", "#8b5cf6")).toBe(true);
    expect(is("green", "#22c55e")).toBe(true);
    expect(is("red", "#ef4444")).toBe(true);
    expect(is("blue", "#ef4444")).toBe(false);
    expect(is("gray", "#8c8c8c")).toBe(true);
    expect(is("black", "#0a0a0a")).toBe(true);
    expect(is("white", "#fafafa")).toBe(true);
  });
});

// four captures: two versions of one address, a block page, and a serif editorial page
const seed = () => {
  const db = openDatabase(":memory:");
  const capture = (
    id: string,
    url: string,
    status: string,
    opts: { type: string | null; heading: string; bucket: string; colors: { hex: string; share: number }[] },
  ) => {
    db.run(
      `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset)
       VALUES (?, ?, ?, ?, ?, ?, 'png:x', 'json:x')`,
      [id, url, url, `h-${id}`, Date.now(), status],
    );
    const put = (kind: string, payload: object) =>
      db.run(`INSERT INTO enrichments VALUES (?, ?, 'test', 'v1', 1, ?)`, [id, kind, JSON.stringify(payload)]);
    put("signals", {
      title: id,
      seoDescription: null,
      typographyRatio: 1,
      pageType: opts.type,
      headingFont: { family: opts.heading, weight: 400 },
      bodyFont: { family: opts.heading, weight: 400 },
    });
    put("color_palette", { colors: opts.colors, buckets: [opts.bucket], meanLuminance: 0.5 });
    Effect.runSync(indexCapture(db, id));
  };
  capture("stripe-1", "https://docs.stripe.com", "complete", { type: "docs", heading: "Inter Variable", bucket: "dark", colors: [{ hex: "#0a0a0a", share: 0.8 }, { hex: "#8b5cf6", share: 0.05 }] });
  capture("stripe-2", "https://docs.stripe.com", "complete", { type: "docs", heading: "Inter Variable", bucket: "light", colors: [{ hex: "#fafafa", share: 0.9 }] });
  capture("blocked-1", "https://blocked.example", "blocked", { type: null, heading: "Arial", bucket: "light", colors: [{ hex: "#ffffff", share: 1 }] });
  capture("paper", "https://paper.example", "complete", { type: "editorial", heading: "Georgia", bucket: "light", colors: [{ hex: "#f5f0e6", share: 0.9 }] });
  return db;
};

describe("search with interpreted words", () => {
  const search = (db: ReturnType<typeof seed>) =>
    {
    const run = makeSearchLibrary({ db, failures: { list: () => Effect.succeed([]) } as never, embed: () => Effect.succeed(null), minVectorScore: 0.3 });
    return (input: Parameters<typeof run>[0]) => Effect.runPromise(run(input));
  };

  it("searches every version of an address and shows one hit per address, with the version counts", async () => {
    const { hits } = await search(seed())({ q: "stripe", limit: 10 });
    expect(hits).toHaveLength(1);
    expect(["stripe-1", "stripe-2"]).toContain(hits[0]!.id);
    expect(hits[0]).toMatchObject({ versions: 2, matched: 2 });
  });

  it("answers filter words from the facets", async () => {
    const run = search(seed());
    expect((await run({ q: "dark", limit: 10 })).hits.map((h) => h.id)).toEqual(["stripe-1"]);
    expect((await run({ q: "serif", limit: 10 })).hits.map((h) => h.id)).toEqual(["paper"]);
    // two versions of one address: one hit, counting both
    for (const word of ["docs", "inter"]) {
      const { hits } = await run({ q: word, limit: 10 });
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({ versions: 2, matched: 2 });
    }
  });

  it("finds a palette by colour name or hex", async () => {
    const run = search(seed());
    expect((await run({ q: "purple", limit: 10 })).hits.map((h) => h.id)).toEqual(["stripe-1"]);
    expect((await run({ q: "#8a5bf5", limit: 10 })).hits.map((h) => h.id)).toEqual(["stripe-1"]);
    expect((await run({ q: "red", limit: 10 })).hits).toEqual([]);
  });

  it("lifts captures that agree with a filter word when other words are searched, and reports what the query became", async () => {
    const out = await search(seed())({ q: "light stripe", limit: 10 });
    // the light version is the one that stays when the two versions are folded into one hit
    expect(out.hits.map((h) => h.id)).toEqual(["stripe-2"]);
    expect(out.hits[0]).toMatchObject({ versions: 2, matched: 2 });
    expect(out.interpreted).toMatchObject({ bucket: "light", text: "stripe" });
  });

  it("hides block pages unless asked", async () => {
    const run = search(seed());
    expect((await run({ q: "blocked", limit: 10 })).hits.map((h) => h.id)).toEqual(["blocked-1"]);
    expect((await run({ q: "arial", limit: 10 })).hits).toEqual([]);
    expect((await run({ q: "arial", status: "blocked", limit: 10 })).hits.map((h) => h.id)).toEqual(["blocked-1"]);
    expect((await run({ q: "light", limit: 10 })).hits.map((h) => h.id)).not.toContain("blocked-1");
  });
});
