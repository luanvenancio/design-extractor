import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { serveStatic } from "./static";

describe("static files of the built UI", () => {
  const root = mkdtempSync(path.join(tmpdir(), "public-"));
  mkdirSync(path.join(root, "assets"));
  writeFileSync(path.join(root, "index.html"), "<p>hi</p>");
  writeFileSync(path.join(root, "assets", "a.js"), "1");

  it("serves the page and its assets with their types", async () => {
    const page = await serveStatic("/", root);
    const asset = await serveStatic("/assets/a.js", root);
    expect([page.status, await page.text(), page.headers.get("content-type")!.startsWith("text/html")]).toEqual([200, "<p>hi</p>", true]);
    expect([asset.status, asset.headers.get("content-type")!.includes("javascript")]).toEqual([200, true]);
  });

  it("answers 404 for anything else, and for paths that climb", async () => {
    for (const p of ["/index.html", "/assets/none.js", "/assets/../index.html", "/assets/%2e%2e%2findex.html", "/assets/..%5cindex.html", "/assets/%zz"])
      expect((await serveStatic(p, root)).status).toBe(404);
  });
});
