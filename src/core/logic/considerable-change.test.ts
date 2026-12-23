import { describe, expect, it } from "bun:test";
import { judge, type VersionFacts } from "./considerable-change";

const base: VersionFacts = {
  contentHash: "h1",
  status: "complete",
  pageType: "saas",
  reading: 2,
  headingFont: "Inter",
  bodyFont: "Inter",
  pageHeight: 4000,
  contentWidth: 1280,
  palette: [
    { hex: "#fbfbfa", share: 0.85 },
    { hex: "#3a2a2d", share: 0.037 },
    { hex: "#c3662d", share: 0.06 },
  ],
  embedding: [1, 0, 0],
};
const next = (over: Partial<VersionFacts>): VersionFacts => ({ ...base, contentHash: "h2", ...over });

describe("judge: is a new capture different enough to keep?", () => {
  it("an equal content hash is always the same", () => {
    expect(judge(base, { ...base, status: "blocked", pageHeight: 1 }).considerable).toBe(false);
  });

  it("slightly different hex values, a few pixels and a small height change are not considerable", () => {
    const v = judge(base, next({ palette: [{ hex: "#fcfcfb", share: 0.85 }, { hex: "#3b2b2e", share: 0.04 }, { hex: "#c4672e", share: 0.06 }], pageHeight: 4150, contentWidth: 1282, embedding: [0.99, 0.1, 0] }));
    expect(v).toEqual({ considerable: false, reasons: [] });
  });

  it("a changed status, page type or font counts, and says why", () => {
    expect(judge(base, next({ status: "blocked" })).reasons).toEqual(["status complete -> blocked"]);
    expect(judge(base, next({ pageType: "docs" })).reasons[0]).toContain("page type");
    expect(judge(base, next({ headingFont: "Lora" })).reasons[0]).toContain("heading font");
    expect(judge(base, next({ bodyFont: null })).reasons[0]).toContain("body font");
  });

  it("a page more than 10 percent taller or shorter counts; a different content width counts", () => {
    expect(judge(base, next({ pageHeight: 5000 })).considerable).toBe(true);
    expect(judge(base, next({ pageHeight: 3000 })).considerable).toBe(true);
    expect(judge(base, next({ contentWidth: 1100 })).considerable).toBe(true);
  });

  it("a colour of 5 percent or more appearing or disappearing counts; a small one does not", () => {
    expect(judge(base, next({ palette: [{ hex: "#fbfbfa", share: 0.85 }, { hex: "#3a2a2d", share: 0.037 }] })).reasons).toEqual(["palette: 0 new, 1 gone"]);
    expect(judge(base, next({ palette: [...base.palette, { hex: "#0000ff", share: 0.2 }] })).reasons).toEqual(["palette: 1 new, 0 gone"]);
    expect(judge(base, next({ palette: [{ hex: "#fbfbfa", share: 0.85 }, { hex: "#c3662d", share: 0.06 }] })).considerable).toBe(false);
  });

  it("screenshots that look different count, but only when both have a vector", () => {
    expect(judge(base, next({ embedding: [0.6, 0.8, 0] })).reasons[0]).toContain("screenshots differ");
    expect(judge(base, next({ embedding: null })).considerable).toBe(false);
    expect(judge({ ...base, embedding: null }, next({ embedding: [0, 1, 0] })).considerable).toBe(false);
  });
});

import { expect as expects, test as check } from "bun:test";
check("an unchanged page is kept again when it is now read more fully", () => {
  const facts = { contentHash: "a", status: "complete", pageType: "saas", reading: 0, headingFont: "Inter", bodyFont: "Inter", pageHeight: 1000, contentWidth: 800, palette: [], embedding: null } as const;
  expects(judge(facts, { ...facts, contentHash: "a", reading: 1 }).considerable).toBe(true);
  expects(judge({ ...facts, reading: 2 }, { ...facts, contentHash: "b", reading: 2 }).considerable).toBe(false);
});
