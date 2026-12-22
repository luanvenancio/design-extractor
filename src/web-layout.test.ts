import { describe, expect, it } from "bun:test";
import { CARD_W, computeLayout, type GroupInput, type Rect, type Sticky } from "../web/src/canvas/layout";

const STEP = CARD_W + 22; // a column's width plus the gap
const LABEL_H = 54;
// a card's site is the letter before its number; "x" cards have none
const siteOf = (id: string) => (id[0] === "x" ? undefined : id[0]);
const colOf = (r: Rect) => Math.round(r.x / STEP);

const all = (ids: string[], extra: Partial<GroupInput> = {}): GroupInput => ({ key: "all", label: "", ids, wide: true, total: ids.length, siteOf, ...extra });
const lay = (ids: string[], heights: Record<string, number> | ((id: string) => number), extra: Partial<GroupInput> = {}, sticky?: Sticky) => {
  const h = typeof heights === "function" ? heights : (id: string) => heights[id] ?? 100;
  return computeLayout([all(ids, extra)], h, sticky).rects;
};

// a small seeded generator, so a failure can be replayed
const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};

// cards made of sites of 1..9 pages and loose cards, in runs as the canvas gathers them
const library = (rand: () => number, n: number) => {
  const ids: string[] = [];
  const letters = "abcdefghijklmnopqrstuvw";
  let site = 0;
  while (ids.length < n) {
    if (rand() < 0.3) ids.push(`x${ids.length}`);
    else {
      const k = 1 + Math.floor(rand() * 9);
      const letter = letters[site++ % letters.length]!;
      for (let i = 0; i < k && ids.length < n; i++) ids.push(`${letter}${site}-${i}`);
    }
  }
  return ids;
};

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
const expectNoOverlap = (rects: Map<string, Rect>, ids: string[]) => {
  const rs = ids.map((id) => [id, rects.get(id)!] as const);
  rs.forEach(([a, ra], i) => rs.slice(i + 1).forEach(([b, rb]) => {
    if (overlaps(ra, rb)) throw new Error(`${a} overlaps ${b}`);
  }));
};

// the runs of a site, as the layout sees them: consecutive ids with one site, two or more
const runsOf = (ids: string[], site: (id: string) => string | undefined) => {
  const runs: string[][] = [];
  for (let i = 0; i < ids.length; ) {
    const s = site(ids[i]!);
    let j = i + 1;
    while (s !== undefined && j < ids.length && site(ids[j]!) === s) j++;
    if (j - i >= 2) runs.push(ids.slice(i, j));
    i = j;
  }
  return runs;
};
// a run's cards share a y and adjacent columns, cols at a time
const expectLevel = (rects: Map<string, Rect>, run: string[], cols: number) => {
  for (let i = 0; i < run.length; i += cols) {
    const chunk = run.slice(i, i + cols).map((id) => rects.get(id)!);
    const first = chunk[0]!;
    for (const r of chunk) expect(r.y).toBe(first.y);
    chunk.forEach((r, k) => expect(colOf(r)).toBe(colOf(first) + k));
  }
};
const colsOf = (rects: Map<string, Rect>, ids: string[]) => Math.max(...ids.map((id) => colOf(rects.get(id)!))) + 1;

// the masonry before level rows: each card in the shortest column, remembered
function masonry(ids: string[], cols: number, heightOf: (id: string) => number) {
  const tops = new Array(cols).fill(0);
  const out = new Map<string, { x: number; y: number }>();
  for (const id of ids) {
    let c = 0;
    for (let i = 1; i < cols; i++) if (tops[i] < tops[c] - 0.5) c = i;
    out.set(id, { x: c * STEP, y: tops[c] + LABEL_H });
    tops[c] += heightOf(id) + 22;
  }
  return out;
}

describe("a site's pages in level rows", () => {
  it("puts the three cards of a site at one y in adjacent columns", () => {
    // 4 columns; two tall loose cards first, so the masonry alone would scatter the site
    const ids = ["x1", "x2", "a1", "a2", "a3"];
    const r = lay(ids, { x1: 300, x2: 100, a1: 120, a2: 80, a3: 200 }, { total: 5 });
    const site = ["a1", "a2", "a3"].map((id) => r.get(id)!);
    expect(new Set(site.map((s) => s.y)).size).toBe(1);
    expect(site.map(colOf)).toEqual([1, 2, 3]);
    // the window starts where the columns are shortest: x2's column, under x2
    expect(site[0]!.y).toBe(r.get("x2")!.y + 100 + 22);
  });

  it("puts a card after the site below it, not in the space above a shorter column", () => {
    const ids = ["x1", "x2", "a1", "a2", "a3", "x3"];
    const r = lay(ids, { x1: 300, x2: 100, a1: 120, a2: 80, a3: 200, x3: 50 }, { total: 6 });
    const siteY = r.get("a1")!.y;
    const x3 = r.get("x3")!;
    expect(x3.y).toBeGreaterThan(siteY);
    // it sits under the shortest of the site's cards
    expect(colOf(x3)).toBe(colOf(r.get("a2")!));
    expect(x3.y).toBe(siteY + 80 + 22);
  });

  it("makes two level rows for a site of cols + 2 pages", () => {
    const ids = Array.from({ length: 6 }, (_, i) => `a${i}`);
    const r = lay(ids, (id) => 100 + Number(id.slice(1)) * 30, { total: 5 }); // 4 columns
    expect(colsOf(r, ids)).toBe(4);
    expectLevel(r, ids, 4);
    const first = r.get("a0")!;
    const second = r.get("a4")!;
    expect(second.y).toBeGreaterThan(first.y);
    // the second row starts under the first row's first column, level with the lower of its two columns
    expect(colOf(second)).toBe(0);
    expect(second.y).toBe(first.y + 130 + 22);
  });

  it("starts a site's second row under its first row's first column, even where other columns are shorter", () => {
    // 4 columns; the first cards are the tallest, so the shortest columns are on the right
    const ids = Array.from({ length: 6 }, (_, i) => `a${i}`);
    const r = lay(ids, (id) => 400 - Number(id.slice(1)) * 60, { total: 5 });
    expectLevel(r, ids, 4);
    const first = r.get("a0")!;
    const second = r.get("a4")!;
    expect(colOf(second)).toBe(colOf(first));
    expect(colOf(r.get("a5")!)).toBe(colOf(first) + 1);
    // level with the lower of the two columns it takes: under a0, the tallest
    expect(second.y).toBe(first.y + 400 + 22);
    expectNoOverlap(r, ids);
  });

  it("keeps a second row under the first when cards come before the site", () => {
    const sticky: Sticky = new Map();
    const ids = ["x1", "x2", "x3", ...Array.from({ length: 6 }, (_, i) => `a${i}`)];
    const h = (id: string) => (id[0] === "x" ? 50 + Number(id.slice(1)) * 40 : 300 - Number(id.slice(1)) * 40);
    const r = lay(ids, h, { total: 5 }, sticky);
    expectLevel(r, ids.slice(3), 4);
    expect(colOf(r.get("a4")!)).toBe(colOf(r.get("a0")!));
    expectNoOverlap(r, ids);
    expect([...lay(ids, h, { total: 5 }, sticky)]).toEqual([...r]);
  });

  it("never overlaps two cards, for 200 random heights with several sites", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rand = rng(seed);
      const ids = library(rand, 200);
      const hs = new Map(ids.map((id) => [id, 60 + Math.floor(rand() * 500)]));
      const sticky: Sticky = new Map();
      // odd seeds: a narrow canvas (6 columns), so sites of up to 9 pages wrap into a second row
      const total = (n: number) => (seed % 2 ? 12 : n);
      const r = lay(ids, (id) => hs.get(id)!, { total: total(ids.length) }, sticky);
      if (seed % 2) expect(sticky.get("all")!.cols).toBe(6);
      expectNoOverlap(r, ids);
      const cols = sticky.get("all")!.cols;
      for (const run of runsOf(ids, siteOf)) expectLevel(r, run, cols);
      // heights change as captures are read, pages are added: still no overlap, still level
      for (const id of ids) if (rand() < 0.2) hs.set(id, 60 + Math.floor(rand() * 500));
      const more = ids.flatMap((id, i) => (siteOf(id) && siteOf(ids[i + 1] ?? "") !== siteOf(id) && rand() < 0.3 ? [id, `${id}+`] : [id]));
      const again = lay(more, (id) => hs.get(id) ?? 150, { total: total(more.length) }, sticky);
      expectNoOverlap(again, more);
      for (const run of runsOf(more, siteOf)) expectLevel(again, run, sticky.get("all")!.cols);
    }
  });

  it("does not move a card between two renders of the same cards", () => {
    const rand = rng(7);
    const ids = library(rand, 120);
    const hs = new Map(ids.map((id) => [id, 60 + Math.floor(rand() * 400)]));
    const sticky: Sticky = new Map();
    const once = lay(ids, (id) => hs.get(id)!, {}, sticky);
    const twice = lay(ids, (id) => hs.get(id)!, {}, sticky);
    expect([...twice]).toEqual([...once]);
  });

  it("keeps a site's first column when a page is added and it still fits", () => {
    const sticky: Sticky = new Map();
    const hs = { x1: 300 };
    const before = lay(["x1", "a1", "a2"], hs, { total: 5 }, sticky); // 4 columns
    expect(colOf(before.get("a1")!)).toBe(1);
    const after = lay(["x1", "a1", "a2", "a3"], hs, { total: 5 }, sticky);
    expect(["a1", "a2", "a3"].map((id) => colOf(after.get(id)!))).toEqual([1, 2, 3]);
  });

  it("shifts a site left when a page is added at the right edge", () => {
    const sticky: Sticky = new Map();
    const hs = { x1: 300, x2: 300 };
    const before = lay(["x1", "x2", "a1", "a2"], hs, { total: 5 }, sticky); // 4 columns
    expect(["a1", "a2"].map((id) => colOf(before.get(id)!))).toEqual([2, 3]);
    const after = lay(["x1", "x2", "a1", "a2", "a3"], hs, { total: 5 }, sticky);
    expect(["a1", "a2", "a3"].map((id) => colOf(after.get(id)!))).toEqual([1, 2, 3]);
    expectNoOverlap(after, ["x1", "x2", "a1", "a2", "a3"]);
  });

  it("keeps a site's columns when a job's id is swapped for the capture's", () => {
    const sticky: Sticky = new Map();
    const hs = { x1: 300 };
    const before = lay(["x1", "a1", "job:a2"], hs, { total: 5, siteOf: (id) => siteOf(id.replace("job:", "")) }, sticky);
    const memo = sticky.get("all")!.map;
    memo.set("a2", memo.get("job:a2")!); // what CanvasView does when the job finishes
    const after = lay(["x1", "a1", "a2"], hs, { total: 5 }, sticky);
    expect(after.get("a1")).toEqual(before.get("a1")!);
    expect(after.get("a2")).toEqual(before.get("job:a2")!);
  });

  it("lays out as before without siteOf, and with sites of one page", () => {
    for (let seed = 1; seed <= 10; seed++) {
      const rand = rng(seed * 31);
      const ids = library(rand, 150);
      const hs = new Map(ids.map((id) => [id, 60 + Math.floor(rand() * 500)]));
      const h = (id: string) => hs.get(id)!;
      const sticky: Sticky = new Map();
      const plain = computeLayout([{ key: "all", label: "", ids, wide: true, total: ids.length }], h, sticky).rects;
      const want = masonry(ids, sticky.get("all")!.cols, h);
      for (const id of ids) expect({ x: plain.get(id)!.x, y: plain.get(id)!.y }).toEqual(want.get(id)!);
      // every card its own site: no runs, so nothing changes either
      const single = lay(ids, h, { siteOf: (id) => id });
      expect([...single]).toEqual([...plain]);
    }
  });
});
