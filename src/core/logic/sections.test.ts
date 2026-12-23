import { describe, expect, it } from "bun:test";
import { answersSearch, rankSections, shapeSections } from "./sections";

const block = (top: number, height: number, text = "words") => ({ top, height, text });

describe("shaping what was cut from a page", () => {
  it("gives a heading strip back to what it introduces", () => {
    expect(shapeSections([block(0, 800, "hero"), block(800, 200, "Pricing"), block(1000, 600, "plans")], 3000)).toMatchObject([
      { top: 0, height: 800 },
      { top: 800, height: 800, text: "Pricing plans" },
    ]);
  });
  it("names the first big block the hero and the one that ends the page the footer", () => {
    const shaped = shapeSections([block(0, 120, ""), block(120, 700), block(820, 900), block(1720, 400)], 2130);
    expect(shaped.map((s) => s.kind)).toEqual([null, "hero", null, "footer"]);
  });
  it("cuts to the height of the screenshot and drops what falls outside", () => {
    expect(shapeSections([block(0, 900), block(900, 900), block(9990, 500)], 1500).map((s) => s.height)).toEqual([900, 600]);
  });
  it("keeps one of two blocks saying the same long text", () => {
    const text = "the same long sentence, said twice by a wrapper and its child ".repeat(3);
    expect(shapeSections([block(0, 500, text), block(500, 500, text)], 1000)).toHaveLength(1);
  });
});

describe("ranking sections for a search", () => {
  const section = (text: string, kind: "hero" | "footer" | null = null, picture: number[] | null = null) => ({ text, kind, picture, words: null });
  it("puts the sections that say it first, and leaves out those with nothing to show for it", () => {
    const found = rankSections("opening hours", [section("our menu"), section("opening hours: monday closed")], { picture: null, words: null });
    expect(found).toEqual([1]);
  });
  it("finds a footer by its position", () => {
    expect(rankSections("footer", [section("shop"), section("contact", "footer")], { picture: null, words: null })[0]).toBe(1);
  });
  it("uses the pictures when there is a model", () => {
    expect(rankSections("dark", [section("a", null, [1, 0]), section("b", null, [0, 1])], { picture: [0, 1], words: null })[0]).toBe(1);
  });
});

describe("whether a section is a real answer", () => {
  const section = (text: string, words: number[] | null = null, picture: number[] | null = null) => ({ text, kind: null, picture, words });
  const none = { picture: null, words: null };
  it("is one when it says most of what was asked", () => {
    expect(answersSearch("frequently asked questions", section("Questions asked before the call"), none)).toBe(true);
    expect(answersSearch("frequently asked questions", section("Ask us anything, questions welcome"), none)).toBe(false);
  });
  it("does not count a word found inside another", () => {
    expect(answersSearch("row of logos", section("browse our logos"), none)).toBe(false);
  });
  it("is one when its text or its picture is close enough", () => {
    const query = { words: [1, 0], picture: [1, 0] };
    expect(answersSearch("x", section("", [0.4, 0.9]), query)).toBe(true);
    expect(answersSearch("x", section("", null, [0.1, 0.99]), query)).toBe(true);
    expect(answersSearch("x", section("", [0.2, 0.98], [0.05, 0.99]), query)).toBe(false);
  });
});
