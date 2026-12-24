import { describe, expect, it } from "bun:test";
import { leadsOf, freshIds, gatherSites, noteJobs, pendingRank } from "../web/src/canvas/sites";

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

describe("ranking captures still being made", () => {
  it("ranks them in the order they were submitted, after every saved card", () => {
    const seq = new Map<string, number>();
    noteJobs(seq, ["j1"]);
    noteJobs(seq, ["j3", "j2", "j1"]); // newest first, as the library hook holds them
    expect(Date.now()).toBeLessThan(pendingRank(seq, "j1"));
    expect(pendingRank(seq, "j1")).toBeLessThan(pendingRank(seq, "j2"));
    expect(pendingRank(seq, "j2")).toBeLessThan(pendingRank(seq, "j3"));
  });

  it("keeps a job's rank when an earlier one is gone", () => {
    const seq = new Map<string, number>();
    noteJobs(seq, ["j2", "j1"]);
    const rank = pendingRank(seq, "j2");
    noteJobs(seq, ["j2"]);
    expect(pendingRank(seq, "j2")).toBe(rank);
  });
});

describe("which cards count as new", () => {
  it("counts none as new while the order holds only jobs", () => {
    const fresh = freshIds(["job:a9"], ["a1", "b1"]);
    expect(fresh.size).toBe(0);
    // the list arrives after the job: the site stays at its saved card
    const siteOf = (id: string) => id.replace("job:", "")[0];
    expect(gatherSites(["a1", "b1", "job:a9"], siteOf, () => 0, fresh)).toEqual(["a1", "job:a9", "b1"]);
  });

  it("counts none as new on the very first fill", () => {
    expect(freshIds([], ["a1"]).size).toBe(0);
  });

  it("counts the added cards as new once a saved card is there", () => {
    expect([...freshIds(["job:a", "b1"], ["a1"])]).toEqual(["a1"]);
  });
});

describe("leadsOf", () => {
  it("is the first card of each site, in the order given", () => {
    const site: Record<string, string | undefined> = { a: "x", b: "x", c: "y", d: undefined, e: "y" };
    expect([...leadsOf(["b", "a", "d", "c", "e"], (id) => site[id])]).toEqual(["b", "c"]);
  });
});
