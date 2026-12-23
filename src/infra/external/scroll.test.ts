import { describe, expect, test } from "bun:test";
import { scrollPage } from "./playwright-harvester.adapter";

/** A page of the given height in a 1080 px window; `grows` is what each scroll step loads below. */
const fakePage = (height: number, grows = 0) => {
  let y = 0;
  let steps = 0;
  const page = {
    viewportSize: () => ({ width: 1280, height: 1080 }),
    mouse: {
      wheel: async (_: number, by: number) => {
        if (by > 0) (steps += 1), (height += grows);
        y = Math.max(0, Math.min(y + by, height - 1080));
      },
    },
    waitForTimeout: async () => {},
    evaluate: async () => ({ y, pageHeight: height }),
  };
  return { page: page as never, steps: () => steps };
};

const scrolled = async (height: number, grows?: number) => {
  const fake = fakePage(height, grows);
  await scrollPage(fake.page, () => {});
  return fake.steps();
};

describe("scrolling a page before it is read", () => {
  test("one screen is scrolled once", async () => expect(await scrolled(1080)).toBe(1));
  test("stops at the bottom", async () => expect(await scrolled(2500)).toBe(2));
  test("a page that keeps growing is bounded", async () => expect(await scrolled(2000, 2000)).toBe(10));
});
