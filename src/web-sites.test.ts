import { describe, expect, it } from "bun:test";
import { gatherSites } from "../web/src/canvas/sites";

// the site is the id's first letter, the rank its number
const siteOf = (id: string) => id[0];
const rankOf = (id: string) => Number(id.slice(1));
const gather = (order: string[], fresh: string[] = []) => gatherSites(order, siteOf, rankOf, new Set(fresh));

describe("keeping a site's cards together", () => {
  it("pulls a site's cards to where its first one is", () => {
    expect(gather(["a1", "b1", "a2"])).toEqual(["a1", "a2", "b1"]);
  });

  it("takes a new card to its site, not the site to the new card", () => {
    expect(gather(["a3", "b1", "a1", "a2"], ["a3"])).toEqual(["b1", "a1", "a2", "a3"]);
  });

  it("gathers at the first card when all of them are new", () => {
    expect(gather(["a2", "b1", "a1"], ["a1", "a2"])).toEqual(["a1", "a2", "b1"]);
  });

  it("changes nothing the second time", () => {
    const once = gather(["a3", "b1", "a1", "c1", "a2"], ["a3"]);
    expect(gather(once)).toEqual(once);
  });

  it("leaves cards without a site where they are among themselves", () => {
    expect(gatherSites(["x", "a2", "y", "a1"], (id) => (id[0] === "a" ? "a" : undefined), rankOf, new Set())).toEqual(["x", "a1", "a2", "y"]);
  });

  it("keeps the order of equal ranks, endless ones included", () => {
    expect(gatherSites(["a2", "b1", "a1"], siteOf, () => Infinity, new Set())).toEqual(["a2", "a1", "b1"]);
  });
});
