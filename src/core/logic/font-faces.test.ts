import { describe, expect, test } from "bun:test";
import { facesIn, namesIn } from "./font-faces";

const css = `
@font-face { font-family: "Inter Variable"; font-weight: 100 900; font-style: normal; unicode-range: U+0000-00FF;
  src: url(data.woff) format("woff"), url('/f/inter.woff2') format("woff2"); }
@font-face{font-family:Other;src:url("o.ttf")}
@font-face { font-family: "Local Only"; src: local("Arial"); }
body { color: red }`;

describe("facesIn", () => {
  test("each face with its descriptors, its woff2 first, addresses resolved against the sheet", () => {
    expect(facesIn(css, "https://a.example/css/main.css")).toEqual([
      { family: "Inter Variable", weight: "100 900", style: "normal", range: "U+0000-00FF", url: "https://a.example/f/inter.woff2" },
      { family: "Other", weight: "normal", style: "normal", url: "https://a.example/css/o.ttf" },
    ]);
  });
});

describe("namesIn", () => {
  test("the names of a font list, lower case and unquoted", () => {
    expect(namesIn(`"Inter Variable", 'SF Pro', sans-serif`)).toEqual(["inter variable", "sf pro", "sans-serif"]);
  });
});
