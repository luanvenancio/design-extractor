import { describe, expect, it } from "bun:test";
import { assessCapture, type CaptureObservations } from "./assess";
import { classifyPageType } from "./page-type";
import { failureText, reasonText } from "./reasons";
import { toFtsQuery } from "./search-query";
import { normalizeUrl, requestedUrl } from "./url";

describe("normalizeUrl", () => {
  it("drops www, tracking parameters, fragment and trailing slash, keeps meaningful query", () => {
    expect(normalizeUrl("https://www.Example.com/path/?utm_source=x&id=7#top")).toBe("https://example.com/path?id=7");
    expect(normalizeUrl("https://linear.app/")).toBe("https://linear.app");
  });

  it("reads a bare host as https and refuses what is not a web address", () => {
    expect(normalizeUrl("linear.app")).toBe("https://linear.app");
    expect(normalizeUrl("ftp://example.com")).toBeNull();
    expect(normalizeUrl("not a link")).toBeNull();
    expect(normalizeUrl("   ")).toBeNull();
  });

  it("requestedUrl keeps what was asked for, only making it loadable", () => {
    expect(requestedUrl("example.com/a?utm_source=x")).toBe("https://example.com/a?utm_source=x");
    expect(requestedUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("assessCapture", () => {
  const clean: CaptureObservations = {
    httpStatus: 200,
    title: "Linear",
    hasHeading: true,
    networkWentIdle: true,
    pageHeight: 5000,
    blockPageText: false,
    nodeCount: 3000,
    topColorShare: 0.5,
  };

  it("is complete when nothing is wrong", () => {
    expect(assessCapture(clean)).toEqual({ status: "complete", reasons: [] });
  });

  it("is partial, with every reason, when the page rendered but a signal is unreliable", () => {
    const r = assessCapture({ ...clean, networkWentIdle: false, hasHeading: false, pageHeight: 20000 });
    expect(r.status).toBe("partial");
    expect(r.reasons).toEqual(["network_never_idle", "no_h1", "screenshot_truncated"]);
  });

  it("is blocked on a challenge page, but a big page that mentions one is not", () => {
    expect(assessCapture({ ...clean, blockPageText: true, nodeCount: 120 }).status).toBe("blocked");
    expect(assessCapture({ ...clean, blockPageText: true, nodeCount: 5000 }).status).toBe("complete");
  });

  it("is blocked on 403 and records the status", () => {
    const r = assessCapture({ ...clean, httpStatus: 403 });
    expect(r.status).toBe("blocked");
    expect(r.reasons).toContain("http_403");
  });

  it("flags a blank screenshot and a missing title", () => {
    const r = assessCapture({ ...clean, title: "", topColorShare: 0.99 });
    expect(r.reasons).toEqual(["no_title", "blank_screenshot"]);
  });
});

describe("classifyPageType", () => {
  const base = {
    domDepth: 10,
    nodeCount: 1000,
    pageHeight: 3000,
    mainContentWidth: 1000,
    typographyRatio: 2,
    interactiveElements: 40,
    dominantColors: ["#fff", "#000"],
    headingFont: { family: null, weight: null },
    bodyFont: { family: null, weight: null },
  };
  const hints = { articles: 0, codeBlocks: 0, priceMatches: 0, cartControls: 0, forms: 0, headings: 4, images: 6, links: 50, words: 300 };

  it("names documentation by address and code blocks", () => {
    expect(
      classifyPageType({ url: "https://docs.stripe.com", title: "Docs", seoDescription: null, signals: { ...base, hints: { ...hints, codeBlocks: 6 } } }),
    ).toBe("docs");
  });

  it("names a shop by cart controls and prices", () => {
    expect(
      classifyPageType({ url: "https://shop.example", title: "Shop", seoDescription: null, signals: { ...base, hints: { ...hints, cartControls: 2, priceMatches: 12 } } }),
    ).toBe("ecommerce");
  });

  it("leaves a page with no evidence unclassified", () => {
    expect(
      classifyPageType({ url: "https://example.com", title: "Example Domain", seoDescription: null, signals: { ...base, typographyRatio: 2, hints: { ...hints, words: 20, images: 0, headings: 1 } } }),
    ).toBe("other");
  });

  it("is unclassified when the capture predates the hints", () => {
    expect(classifyPageType({ url: "https://x.example", title: "x", seoDescription: null, signals: base })).toBe("other");
  });
});

describe("toFtsQuery", () => {
  it("quotes every word as a prefix term so punctuation cannot be read as syntax", () => {
    expect(toFtsQuery('dark "minimal" saas-landing: (and)')).toBe('"dark"* OR "minimal"* OR "saas"* OR "landing"*');
  });

  it("drops filler words and returns null when nothing is left", () => {
    expect(toFtsQuery("sites with the design")).toBeNull();
    expect(toFtsQuery("???")).toBeNull();
  });
});

describe("reason wording", () => {
  it("gives plain words for codes and failures", () => {
    expect(reasonText("http_403")).toBe("The server answered 403");
    expect(reasonText("no_h1")).toContain("heading");
    expect(failureText("NavigationFailed", "page.goto: net::ERR_NAME_NOT_RESOLVED at https://x/")).toBe("The address could not be found.");
    expect(failureText("NavigationTimeout", "page.goto: Timeout 20000ms exceeded.")).toContain("20 seconds");
    expect(failureText("Interrupted", "")).toContain("server stopped");
  });
});
