import { describe, expect, it } from "bun:test";
import { cut, isAddress } from "../web/src/lib/cut";
import { readableHost } from "../web/src/lib/links";

/** Every character one wide, as a font that is easy to count with. */
const width = (s: string) => [...s].length;

describe("cut", () => {
  it("leaves what fits", () => expect(cut("linear.app", 10, width)).toBe("linear.app"));
  it("cuts the end, with the dots counted in the room", () => expect(cut("Plan, build and review", 10, width)).toBe("Plan, bui…"));
  it("cuts the middle of an address, keeping more of its end", () =>
    expect(cut("bartholomew.northwind-holdings.example.com", 20, width, "middle")).toBe("barthol….example.com"));
  it("never leaves half an emoji", () => {
    for (let max = 2; max < 12; max++) expect(cut("ab🚀👩‍👩‍👧🎨cdefghij", max, (s) => s.length)).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|‍…/);
  });
  it("gives the dots alone when nothing fits", () => expect(cut("abcdef", 1, width)).toBe("…"));
});

describe("isAddress", () => {
  it("tells an address from a title", () => {
    expect(isAddress("linear.app/pricing")).toBe(true);
    expect(isAddress("Pricing – Linear")).toBe(false);
    expect(isAddress("Landing")).toBe(false);
  });
});

describe("readableHost", () => {
  it("reads an international name", () => {
    expect(readableHost("xn--mnchen-3ya.de")).toBe("münchen.de");
    expect(readableHost("xn--wgv71a119e.jp")).toBe("日本語.jp");
  });
  it("leaves one that mixes alphabets, which could pass for another site", () => expect(readableHost("xn--pple-43d.com")).toBe("xn--pple-43d.com"));
  it("leaves what it cannot read", () => expect(readableHost("xn--!!!.com")).toBe("xn--!!!.com"));
  it("leaves plain names", () => expect(readableHost("linear.app")).toBe("linear.app"));
});
