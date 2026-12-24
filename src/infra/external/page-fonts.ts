import { promises as fs } from "fs";
import path from "path";
import type { Page, Response } from "playwright";
import { facesIn, namesIn } from "@core/logic/font-faces";
import type { KeptFont, RawLook } from "@core/logic/look";

const MAX_FONTS = 8;
const MAX_FONT_BYTES = 2_000_000;

/**
 * Watches what the page loads and, once its text has been read, writes to disk the font files that
 * text is set in. Call before the page is opened. Never fails: a font is a bonus to a capture.
 */
export const watchFonts = (page: Page) => {
  const sheets: Promise<{ url: string; css: string } | null>[] = [];
  const files = new Map<string, Response>();
  page.on("response", (response) => {
    const type = response.request().resourceType();
    if (type === "font") files.set(response.url(), response);
    if (type === "stylesheet") sheets.push(response.text().then((css) => ({ url: response.url(), css }), () => null));
  });

  return async (look: RawLook, workDir: string, id: string): Promise<KeptFont[]> => {
    try {
      const used = new Set([...look.buttons.map((b) => b.style), look.heading?.style, look.body?.style].flatMap((s) => (s ? namesIn(s.font) : [])));
      const inline = await page.evaluate(() => ({ url: location.href, css: Array.from(document.querySelectorAll("style"), (s) => s.textContent ?? "").join("\n") }));
      const faces = [...(await Promise.all(sheets)), inline].flatMap((sheet) => (sheet ? facesIn(sheet.css, sheet.url) : []));
      const kept: KeptFont[] = [];
      for (const { url, ...face } of faces) {
        if (kept.length === MAX_FONTS || !used.has(face.family.toLowerCase())) continue;
        // only what the page itself loaded: nothing is fetched for this
        const bytes = url.startsWith("data:") ? Buffer.from(url.slice(url.indexOf(",") + 1), "base64") : await files.get(url)?.body().catch(() => undefined);
        if (!bytes?.length || bytes.length > MAX_FONT_BYTES) continue;
        const file = path.join(workDir, `${id}-font${kept.length}`);
        await fs.writeFile(file, bytes);
        kept.push({ ...face, file });
      }
      return kept;
    } catch {
      return [];
    }
  };
};
