import { Effect } from "effect";
import { describe, expect, it } from "bun:test";
import { openDatabase } from "@infra/sqlite/db";
import { addressWords, facetText, fontStyle, fontText, fontWords } from "./index-words";
import { indexCapture } from "./reprocess";

describe("index words", () => {
  it("turns an address into host and path words", () => {
    expect(addressWords("https://www.docs.stripe.com/payments/checkout?x=1")).toBe("docs.stripe.com payments checkout");
    expect(addressWords("not a url")).toBe("not a url");
  });

  it("splits font names, including camel case", () => {
    expect(fontWords("NotionInter")).toEqual(["notion", "inter"]);
    expect(fontWords("SF Pro Text")).toEqual(["sf", "pro", "text"]);
  });

  it("guesses serif, sans and mono from the family name", () => {
    expect(fontStyle("Times New Roman")).toBe("serif");
    expect(fontStyle("Tiempos Headline")).toBe("serif");
    expect(fontStyle("Inter Variable")).toBe("sans");
    expect(fontStyle("Berkeley Mono")).toBe("mono");
    expect(fontStyle("sans-serif")).toBe("sans");
    expect(fontStyle(null)).toBeNull();
  });

  it("writes fonts and facets as words", () => {
    expect(fontText({ family: "Georgia", weight: 400 }, { family: "Inter", weight: 400 })).toContain("serif");
    expect(facetText("docs", "dark")).toBe("docs documentation dark dark mode");
  });
});

describe("indexCapture", () => {
  it("makes address, fonts, page type and colour bucket searchable", () => {
    const db = openDatabase(":memory:");
    db.run(
      `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset)
       VALUES ('c1', 'https://docs.stripe.com/api', 'https://docs.stripe.com/api', 'h', 1, 'complete', 'png:x', 'json:x')`,
    );
    const put = (kind: string, payload: object) =>
      db.run(`INSERT INTO enrichments VALUES ('c1', ?, 'test', 'v1', 1, ?)`, [kind, JSON.stringify(payload)]);
    put("signals", {
      title: "Stripe API",
      seoDescription: "Payments infrastructure",
      typographyRatio: 1,
      pageType: "docs",
      headingFont: { family: "Georgia", weight: 400 },
      bodyFont: { family: "sohne-var", weight: 400 },
    });
    put("color_palette", { colors: [], buckets: ["dark"], meanLuminance: 0.1 });
    Effect.runSync(indexCapture(db, "c1"));

    const hit = (m: string) => (db.query("SELECT count(*) n FROM search_fts WHERE search_fts MATCH ?").get(m) as { n: number }).n;
    for (const word of ["stripe", "api", "georgia", "serif", "sohne", "docs", "dark", "payments"]) {
      expect(hit(`"${word}"*`)).toBe(1);
    }
    expect(hit('"portfolio"*')).toBe(0);
  });
});
