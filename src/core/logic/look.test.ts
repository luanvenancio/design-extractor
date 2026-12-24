import { describe, expect, test } from "bun:test";
import { summarizeLook, PILL, type RawLook } from "./look";

const box = { top: 10, left: 10, width: 120, height: 40 };
const button = (over: Partial<RawLook["buttons"][number]> = {}) => ({
  box,
  radius: 8,
  background: "rgb(0, 0, 0)",
  color: "rgb(255, 255, 255)",
  border: null,
  ...over,
});
const raw = (over: Partial<RawLook> = {}): RawLook => ({ radii: [], buttons: [], shadows: [], gaps: [], heading: null, body: null, ...over });

describe("summarizeLook", () => {
  test("the radii used most, pills counted as one", () => {
    const look = summarizeLook(raw({ radii: [8, 8, 8, 12, 12, PILL, 2.4, 0] }));
    expect(look.radius).toEqual([
      { value: 8, count: 3 },
      { value: 12, count: 2 },
      { value: PILL, count: 1 },
    ]);
  });

  test("buttons that look alike are one style, most common first", () => {
    const look = summarizeLook(raw({ buttons: [button({ background: "rgb(1, 2, 3)" }), button(), button()] }));
    expect(look.buttons.map((b) => [b.background, b.count])).toEqual([
      ["rgb(0, 0, 0)", 2],
      ["rgb(1, 2, 3)", 1],
    ]);
  });

  test("at most three button styles and three shadows", () => {
    const look = summarizeLook(
      raw({ buttons: [2, 4, 6, 8].map((radius) => button({ radius })), shadows: ["a", "b", "c", "d", "a"] }),
    );
    expect(look.buttons).toHaveLength(3);
    expect(look.shadows).toEqual(["a", "b", "c"]);
  });

  test("the space between blocks is the middle one of the large gaps", () => {
    expect(summarizeLook(raw({ gaps: [4, 8, 64, 96, 128] })).sectionGap).toBe(96);
    expect(summarizeLook(raw({ gaps: [4, 8] })).sectionGap).toBeNull();
  });

  test("text samples are passed on", () => {
    expect(summarizeLook(raw({ heading: box })).samples).toEqual({ heading: box, body: null });
  });
});
