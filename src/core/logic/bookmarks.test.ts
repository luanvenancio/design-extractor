import { describe, expect, it } from "bun:test";
import { parseBookmarks } from "./bookmarks";

const file = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 ADD_DATE="1">Design</H3>
  <DL><p>
    <DT><H3>Pricing</H3>
    <DL><p><DT><A HREF="https://a.example/?x=1&amp;y=2" ADD_DATE="2">A &amp; B</A></DL><p>
    <DT><A HREF="https://b.example/">B</A>
    <DT><A HREF="javascript:void(0)">script</A>
  </DL><p>
  <DT><A HREF="http://c.example/">C</A>
</DL><p>`;

describe("parseBookmarks", () => {
  it("keeps web links with the folder each sits in", () => {
    expect(parseBookmarks(file)).toEqual([
      { url: "https://a.example/?x=1&y=2", title: "A & B", folder: "Design/Pricing" },
      { url: "https://b.example/", title: "B", folder: "Design" },
      { url: "http://c.example/", title: "C", folder: "" },
    ]);
  });
});
