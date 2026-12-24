import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { Effect } from "effect";
import type { Captured, IHarvester } from "@core/domain/ports";
import type { ProgressSink } from "@core/domain/progress";
import type { PageHints, PageLink, SignalProfile } from "@core/domain/types";
import { BrowserCrashed, BrowserInitFailed, DomExtractionFailed, NavigationFailed, NavigationTimeout, detailOf, type HarvestError } from "@core/errors/harvest";
import type { RawSection } from "@core/logic/sections";
import { PILL, type RawLook } from "@core/logic/look";
import { BLOCK_PAGE_PATTERN, MAX_SCREENSHOT_HEIGHT } from "@core/logic/assess";
import { acquireScoped, type ManagedResource } from "./browser-resource";
import { withCaptureResilience } from "./capture-resilience";
import { makeBrowserHolder, type BrowserHolder } from "./browser-holder";
import { classifyStepError, type CaptureStep } from "./classify";

export const PAGE_WIDTH = 1280;
/** Screenshots are taken at this device scale: a 1280 px page is stored 2560 px wide. */
export const CAPTURE_SCALE = 2;
import { watchFonts } from "./page-fonts";

const NAVIGATION_TIMEOUT_MS = 20_000;
const NETWORK_IDLE_WAIT_MS = 8_000;
/** The most a page is scrolled, in steps of most of a window: about the height a screenshot keeps. */
const MAX_SCROLL_STEPS = 10;
/** The whole attempt (load, scroll, extract, screenshot). Pages that finish are far below it. */
export const ATTEMPT_TIMEOUT_MS = 60_000;
const SCREENSHOT_QUALITY = 92;
const MENU_LINKS = 'header a[href], nav a[href], footer a[href], [role="navigation"] a[href]';
const MAX_MENU_LINKS = 300;
/** As much of the page's text as is kept for search. */
const MAX_TEXT = 20_000;
/** Reading a menu waits less for the network than a capture: menus are in the first HTML or soon after. */
const LINKS_NETWORK_IDLE_WAIT_MS = 3_000;
/** The whole links visit (load, wait, read). */
const LINKS_TIMEOUT_MS = 30_000;
/** The scroll recording: its picture size, how long it moves, and the most the whole visit may take. */
const VIDEO_SIZE = { width: 1280, height: 1080 };
/** The page is held still at its top before scrolling, so a player can start on a loaded page. */
const VIDEO_HOLD_MS = 1_500;
const VIDEO_STEPS = 90;
const VIDEO_STEP_MS = 60;
const VIDEO_TIMEOUT_MS = 30_000;

type PageSession = { readonly context: BrowserContext; readonly page: Page };

/**
 * Playwright's own Chromium when it is installed, otherwise the Edge or Chrome
 * already on the machine, so a first capture needs no separate download.
 */
/** Runs a log effect from the callbacks that live outside Effect. */
type Report = (effect: Effect.Effect<void>) => void;

const launchBrowser = async (report: Report): Promise<Browser> => {
  const attempts: { channel?: string }[] = [{}, { channel: "msedge" }, { channel: "chrome" }];
  let lastError: unknown;
  for (const options of attempts) {
    try {
      const browser = await chromium.launch({ headless: true, handleSIGINT: false, ...options });
      report(Effect.logInfo("Browser started").pipe(Effect.annotateLogs({ browser: options.channel ?? "playwright-chromium", version: browser.version() })));
      return browser;
    } catch (cause) {
      lastError = cause;
    }
  }
  throw lastError;
};

export class PlaywrightHarvesterAdapter implements IHarvester {
  constructor(
    private readonly browser: BrowserHolder,
    private readonly workDir: string,
  ) {}

  /** The browser is launched by the first capture that needs it. */
  static init(report: Report, workDir: string): PlaywrightHarvesterAdapter {
    return new PlaywrightHarvesterAdapter(makeBrowserHolder(() => launchBrowser(report)), workDir);
  }

  async close(): Promise<void> {
    await Effect.runPromise(this.browser.close);
  }

  /**
   * One capture, with its context opened and closed around each attempt and the
   * retry/timeout policy of capture-resilience. The timeout bounds the *whole*
   * attempt (navigate + scroll + extract + screenshot), so a hang in any step
   * cannot block the job. Interrupting it closes the context.
   */
  capture(url: string, onProgress?: ProgressSink): Effect.Effect<Captured, HarvestError> {
    const holder = this.browser;
    const workDir = this.workDir;

    const sessionResource = (browser: Browser): ManagedResource<PageSession> => ({
      acquire: async () => {
        await fs.mkdir(workDir, { recursive: true });
        const context = await browser.newContext({
          viewport: { width: PAGE_WIDTH, height: 1080 },
          deviceScaleFactor: CAPTURE_SCALE,
        });
        const page = await context.newPage();
        return { context, page };
      },
      release: async ({ context }) => {
        await context.close();
      },
    });

    return Effect.suspend(() => {
      const startedAt = Date.now();
      let attempts = 0;

      // Effect.suspend re-evaluates this closure on every retry, so a fresh
      // snapshotId (and therefore a fresh file name) is minted per attempt.
      const attempt = Effect.suspend(() => {
        const snapshotId = randomUUID();
        attempts += 1;
        return Effect.scoped(
          Effect.gen(function* () {
            const browser = yield* holder.get.pipe(Effect.mapError((e) => new BrowserInitFailed({ url, detail: e.detail })));
            const session = yield* acquireScoped(sessionResource(browser), (cause): HarvestError =>
              browser.isConnected() ? new BrowserInitFailed({ url, detail: detailOf(cause) }) : new BrowserCrashed({ url, detail: detailOf(cause) }),
            );
            const at: { step: CaptureStep } = { step: "navigate" };
            return yield* Effect.tryPromise({
              try: () => runCaptureSteps(session.page, url, snapshotId, workDir, at, onProgress),
              catch: (cause) => classifyStepError(cause, at.step, browser.isConnected(), url),
            });
          }),
        ).pipe(
          Effect.tapError((error) => Effect.logWarning("Capture attempt failed").pipe(Effect.annotateLogs({ error: error._tag, detail: error.detail }))),
          Effect.withSpan("capture.attempt", { attributes: { url, attempt: attempts } }),
          Effect.annotateLogs({ attempt: attempts }),
        );
      });

      /** Outside the attempt's time limit and never a failure: a page that cannot be recorded is still captured. */
      const withVideo = (captured: Captured) =>
        captured.diagnostics.blockPageText
          ? Effect.succeed(captured)
          : holder.get.pipe(
              Effect.flatMap((browser) => Effect.tryPromise(() => recordScroll(browser, captured.snapshot.url, workDir))),
              Effect.timeout(VIDEO_TIMEOUT_MS),
              Effect.map((videoAbsolute) => ({ ...captured, paths: { ...captured.paths, videoAbsolute } })),
              Effect.catch((error) => Effect.logWarning("The page could not be recorded").pipe(Effect.annotateLogs({ url, detail: detailOf(error) }), Effect.as(captured))),
              Effect.withSpan("capture.video"),
            );

      return withCaptureResilience(attempt, { url, timeoutMs: ATTEMPT_TIMEOUT_MS }).pipe(
        Effect.flatMap(withVideo),
        Effect.tapError((error) => Effect.logError("Capture failed after retries").pipe(Effect.annotateLogs({ error: error._tag, detail: error.detail }))),
        Effect.map((success) => ({ ...success, diagnostics: { ...success.diagnostics, durationMs: Date.now() - startedAt, attempts } })),
      );
    });
  }

  /**
   * A short visit for the page's menu links: load, a brief wait for the network, read, close.
   * No scrolling, no screenshot, one attempt. An error status or an unreadable page is a failure.
   */
  links(url: string): Effect.Effect<PageLink[], HarvestError> {
    const holder = this.browser;
    const sessionResource = (browser: Browser): ManagedResource<PageSession> => ({
      acquire: async () => {
        const context = await browser.newContext({ viewport: { width: PAGE_WIDTH, height: 1080 } });
        return { context, page: await context.newPage() };
      },
      release: async ({ context }) => {
        await context.close();
      },
    });

    return Effect.scoped(
      Effect.gen(function* () {
        const browser = yield* holder.get.pipe(Effect.mapError((e) => new BrowserInitFailed({ url, detail: e.detail })));
        const { page } = yield* acquireScoped(sessionResource(browser), (cause): HarvestError =>
          browser.isConnected() ? new BrowserInitFailed({ url, detail: detailOf(cause) }) : new BrowserCrashed({ url, detail: detailOf(cause) }),
        );
        const response = yield* Effect.tryPromise({
          try: () => page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS }),
          catch: (cause) => classifyStepError(cause, "navigate", browser.isConnected(), url),
        });
        const status = response?.status() ?? null;
        if (status !== null && status >= 400) return yield* new NavigationFailed({ url, detail: `The page answered with HTTP ${status}` });
        yield* Effect.promise(() => page.waitForLoadState("networkidle", { timeout: LINKS_NETWORK_IDLE_WAIT_MS }).catch(() => {}));
        const links = yield* Effect.promise(() => readPageLinks(page));
        if (!links) return yield* new DomExtractionFailed({ url, detail: "The page's links could not be read" });
        return links;
      }),
    ).pipe(
      Effect.timeoutOrElse({
        duration: LINKS_TIMEOUT_MS,
        orElse: () => Effect.fail(new NavigationTimeout({ url, detail: `Timeout: reading the links exceeded ${LINKS_TIMEOUT_MS} ms` })),
      }),
      Effect.tapError((error) => Effect.logWarning("Reading the menu links failed").pipe(Effect.annotateLogs({ error: error._tag, detail: error.detail }))),
    );
  }
}

async function runCaptureSteps(page: Page, url: string, snapshotId: string, workDir: string, at: { step: CaptureStep }, onProgress?: ProgressSink): Promise<Captured> {
  const report: ProgressSink = onProgress ?? (() => {});
  report({ stage: "loading" });
  const stopFrames = await startFrames(page, report);
  const keepFonts = watchFonts(page);
  let response: Awaited<ReturnType<Page["goto"]>>;
  try {
    response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
  } catch (cause) {
    await stopFrames();
    throw cause;
  }
  report({ stage: "loaded", httpStatus: response?.status() ?? null });

  // Many sites never go idle (analytics, video). That is recorded, not fatal.
  let networkWentIdle = true;
  try {
    await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_WAIT_MS });
  } catch {
    networkWentIdle = false;
  }

  at.step = "extract";
  await scrollPage(page, report);

  report({ stage: "extracting" });
  const { docHeight, textSample, text, ...signals } = await extractSignals(page);
  const title = await page.title();
  // a page with no description tag must not wait out Playwright's 30 s default
  const seoDescription = await page
    .locator('meta[name="description"]')
    .first()
    .getAttribute("content", { timeout: 1_500 })
    .catch(() => null);

  const links = await readPageLinks(page);
  const sections = await readSections(page);
  const read = await readLook(page);
  const look = read && { ...read, fonts: await keepFonts(read, workDir, snapshotId) };

  const clipHeight = Math.max(1080, Math.min(docHeight, MAX_SCREENSHOT_HEIGHT));
  await stopFrames();
  at.step = "screenshot";
  report({ stage: "screenshot" });
  const screenshotPath = path.join(workDir, `${snapshotId}.jpg`);
  await page.screenshot({
    path: screenshotPath,
    fullPage: true,
    clip: { x: 0, y: 0, width: PAGE_WIDTH, height: clipHeight },
    type: "jpeg",
    quality: SCREENSHOT_QUALITY,
  });

  // after a failed load the page is the browser's own error page, whose address is not the site's
  const loaded = page.url();
  const finalUrl = loaded.startsWith("http://") || loaded.startsWith("https://") ? loaded : url;
  return {
    snapshot: {
      id: snapshotId,
      url: finalUrl,
      timestamp: new Date(),
      meta: { title, seoDescription },
      signals,
      designDescription: "",
      screenshotPath,
      ...(links && { links }),
      ...(sections && { sections }),
      ...(look && { look }),
      text: text.slice(0, MAX_TEXT),
    },
    paths: { screenshotRelative: screenshotPath, screenshotAbsolute: screenshotPath },
    diagnostics: {
      finalUrl,
      httpStatus: response?.status() ?? null,
      networkWentIdle,
      blockPageText: BLOCK_PAGE_PATTERN.test(`${title} ${textSample}`),
      pageHeight: docHeight,
      screenshotWidth: PAGE_WIDTH * CAPTURE_SCALE,
      screenshotHeight: clipHeight * CAPTURE_SCALE,
      captureScale: CAPTURE_SCALE,
      screenshotExtension: "jpg",
      durationMs: 0,
      attempts: 1,
    },
  };
}

/** A visit of its own, so the recording starts at the top and shows nothing but the page being scrolled. */
async function recordScroll(browser: Browser, url: string, workDir: string): Promise<string> {
  const context = await browser.newContext({ viewport: { width: PAGE_WIDTH, height: 1080 }, recordVideo: { dir: workDir, size: VIDEO_SIZE } });
  const page = await context.newPage();
  const video = page.video();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    await page.waitForTimeout(VIDEO_HOLD_MS);
    for (let i = 0; i < VIDEO_STEPS; i++) {
      await page.mouse.wheel(0, 90);
      await page.waitForTimeout(VIDEO_STEP_MS);
    }
  } finally {
    await context.close();
  }
  if (!video) throw new Error("No video was recorded");
  return video.path();
}

/** Measures how the page is shaped, at the top of the page, in the coordinates of the screenshot. */
async function readLook(page: Page): Promise<RawLook | undefined> {
  try {
    return await page.evaluate((pill) => {
      const clear = (c: string) => c === "transparent" || /,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
      const boxOf = (r: DOMRect) => ({ top: Math.round(r.top + window.scrollY), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) });
      const seen = (el: Element, r: DOMRect) => r.width >= 2 && r.height >= 2 && r.right > 0 && r.left < window.innerWidth && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const ownText = (el: Element) =>
        Array.from(el.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent ?? "")
          .join("")
          .trim();

      const styleOf = (s: CSSStyleDeclaration) => ({ font: s.fontFamily, size: parseFloat(s.fontSize) || 16, weight: s.fontWeight, lineHeight: s.lineHeight, spacing: s.letterSpacing, transform: s.textTransform, color: s.color });
      const behind = (from: Element | null) => {
        for (let el = from; el; el = el.parentElement) {
          const c = getComputedStyle(el).backgroundColor;
          if (!clear(c)) return c;
        }
        return "rgb(255, 255, 255)";
      };

      const radii: number[] = [];
      const shadows: string[] = [];
      const buttons: Record<string, unknown>[] = [];
      const content: [number, number][] = [];
      const texts: { el: Element; chars: number; size: number; r: DOMRect }[] = [];
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *")).slice(0, 6000)) {
        const r = el.getBoundingClientRect();
        if (!seen(el, r)) continue;
        const s = getComputedStyle(el);
        const own = ownText(el);
        const media = /^(IMG|VIDEO|SVG|CANVAS|IFRAME|INPUT)$/i.test(el.tagName);
        if (own || media) content.push([r.top + window.scrollY, r.bottom + window.scrollY]);
        if (own) texts.push({ el, chars: own.length, size: parseFloat(s.fontSize) || 16, r });

        const border = parseFloat(s.borderTopWidth) > 0 && !clear(s.borderTopColor) ? s.borderTopColor : null;
        const background = clear(s.backgroundColor) ? null : s.backgroundColor;
        const surface = background !== null || border !== null || media || s.boxShadow !== "none";
        const corner = parseFloat(s.borderTopLeftRadius) || 0;
        const radius = corner > 0 && (s.borderTopLeftRadius.endsWith("%") ? corner >= 50 : corner >= r.height / 2 - 1) ? pill : corner;
        if (surface && radius > 0 && r.width >= 40 && r.height >= 24) radii.push(radius);
        if (s.boxShadow !== "none" && r.width >= 40 && r.height >= 24) shadows.push(s.boxShadow);

        const label = (el.innerText ?? "").trim();
        if (
          el.matches('button, a, [role="button"], input[type="submit"]') &&
          (background !== null || border !== null) &&
          parseFloat(s.paddingLeft) >= 8 &&
          r.height >= 24 && r.height <= 80 && r.width >= 48 && r.width <= 400 &&
          label.length > 0 && label.length <= 30
        )
          buttons.push({ box: boxOf(r), radius, background, color: s.color, border, label, style: styleOf(s), shadow: s.boxShadow === "none" ? null : s.boxShadow, image: s.backgroundImage.includes("gradient") ? s.backgroundImage : null, backdrop: behind(el.parentElement) });
      }

      // the empty bands between one piece of content and the next
      content.sort((a, b) => a[0] - b[0]);
      const gaps: number[] = [];
      let bottom = content[0]?.[1] ?? 0;
      for (const [top, end] of content) {
        if (top - bottom > 0 && top - bottom < 600) gaps.push(Math.round(top - bottom));
        bottom = Math.max(bottom, end);
      }

      // the headline is what is set largest; the body sample is the longest run near the usual size
      const headline = texts.filter((t) => t.chars >= 8).sort((a, b) => b.size - a.size || a.r.top - b.r.top)[0];
      const usual = [...texts].sort((a, b) => b.chars - a.chars)[0];
      const paragraph = texts.filter((t) => t !== headline && usual && Math.abs(t.size - usual.size) <= 1 && t.r.width >= 200).sort((a, b) => b.chars - a.chars)[0];
      const sample = (el: Element | undefined, height: number) => {
        if (!el) return null;
        const box = boxOf(el.getBoundingClientRect());
        const text = ((el as HTMLElement).innerText ?? "").trim().slice(0, 240);
        return { ...box, height: Math.min(box.height, height), text, style: styleOf(getComputedStyle(el)), backdrop: behind(el) };
      };
      // a headline is often cut into spans; the heading that holds them is the whole of it
      return { styled: true as const, radii, shadows, buttons: buttons.slice(0, 80) as unknown as RawLook["buttons"], gaps, heading: sample(headline?.el.closest("h1, h2, h3") ?? headline?.el, 320), body: sample(paragraph?.el, 140) };
    }, PILL);
  } catch {
    return undefined;
  }
}

/**
 * The blocks a visitor sees one after another: the page's boxes, opened up while they are
 * taller than a section is. Undefined when the page cannot be read.
 */
async function readSections(page: Page): Promise<RawSection[] | undefined> {
  try {
    return await page.evaluate(() => {
      const out: { top: number; height: number; text: string }[] = [];
      const blocks = (el: Element) =>
        Array.from(el.children).filter((child) => {
          const box = child.getBoundingClientRect();
          const style = getComputedStyle(child);
          return box.height >= 80 && box.width >= 600 && style.position !== "fixed" && style.visibility !== "hidden" && style.opacity !== "0";
        });
      const walk = (el: Element, depth: number): void => {
        const box = el.getBoundingClientRect();
        const kids = blocks(el);
        const wrapper = kids.length === 1 && kids[0]!.getBoundingClientRect().height >= box.height * 0.85;
        if (depth < 25 && (wrapper || (box.height > 900 && kids.length >= 1))) return kids.forEach((kid) => walk(kid, depth + 1));
        if (box.height >= 120 && out.length < 60) {
          out.push({ top: box.top + window.scrollY, height: box.height, text: ((el as HTMLElement).innerText || "").replace(/\s+/g, " ").trim().slice(0, 3000) });
        }
      };
      walk(document.body, 0);
      return out;
    });
  } catch {
    return undefined;
  }
}

/** The links of the page's menus, in document order. Undefined when the page cannot be read. */
export async function readPageLinks(page: Page): Promise<PageLink[] | undefined> {
  try {
    return await page.evaluate(
      ({ selector, max }) =>
        Array.from(document.querySelectorAll(selector))
          // an <a> inside an <svg> has no address string
          .filter((a): a is HTMLAnchorElement => a instanceof HTMLAnchorElement)
          .slice(0, max)
          .map((a) => {
            // textContent, not innerText: the items of a closed menu count too. It would also read inline styles and scripts.
            const copy = a.cloneNode(true) as HTMLAnchorElement;
            copy.querySelectorAll("style, script").forEach((el) => el.remove());
            return { href: a.href, text: (copy.textContent ?? "").replace(/\s+/g, " ").trim() || (a.getAttribute("aria-label") ?? "").trim() };
          }),
      { selector: MENU_LINKS, max: MAX_MENU_LINKS },
    );
  } catch {
    return undefined;
  }
}

export async function scrollPage(page: Page, report: ProgressSink): Promise<void> {
  const viewportHeight = page.viewportSize()?.height || 1080;
  const where = () =>
    page
      .evaluate(() => ({ y: window.scrollY, pageHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) }))
      .catch(() => null);
  for (let i = 0; i < MAX_SCROLL_STEPS; i++) {
    await page.mouse.wheel(0, viewportHeight * 0.8);
    await page.waitForTimeout(200);
    const at = await where();
    if (!at) continue;
    report({ stage: "scrolling", ...at });
    // the bottom is in view; a page that loads more as it goes has grown by now and is scrolled on
    if (at.y + viewportHeight >= at.pageHeight - 1) break;
  }
  await page.mouse.wheel(0, -99999);
  await page.waitForTimeout(500);
}

/** Frames shown on the card while the page is visited: small, a few per second. */
const FRAME_WIDTH = 480;
const FRAME_INTERVAL_MS = 160;
const FRAME_QUALITY = 55;

/**
 * Streams what the browser draws, through the screencast protocol, until the returned
 * function is called. Never throws: a page that cannot be watched is still captured.
 */
async function startFrames(page: Page, report: ProgressSink): Promise<() => Promise<void>> {
  try {
    const cdp = await page.context().newCDPSession(page);
    let last = 0;
    cdp.on("Page.screencastFrame", (frame: { data: string; sessionId: number }) => {
      void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
      const now = Date.now();
      if (now - last < FRAME_INTERVAL_MS) return;
      last = now;
      report({ stage: "frame", data: frame.data });
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: FRAME_QUALITY, maxWidth: FRAME_WIDTH, maxHeight: Math.round(FRAME_WIDTH * (1080 / 1280)), everyNthFrame: 1 });
    return async () => {
      await cdp.send("Page.stopScreencast").catch(() => {});
      await cdp.detach().catch(() => {});
    };
  } catch {
    return async () => {};
  }
}

type Extracted = SignalProfile & {
  readonly hints: PageHints;
  readonly docHeight: number;
  readonly textSample: string;
  readonly text: string;
};

async function extractSignals(page: Page): Promise<Extracted> {
  return page.evaluate(() => {
    // Any CSS colour syntax (oklch, lab, names) as rgb(); null when it is mostly see-through.
    const ink = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgbOf = (css: string): [number, number, number] | null => {
      ink.clearRect(0, 0, 1, 1);
      ink.fillStyle = css;
      ink.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data;
      return a! < 128 ? null : [r!, g!, b!];
    };
    const css = (c: readonly number[]) => `rgb(${c.join(", ")})`;
    const luminance = (c: readonly number[]) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: readonly number[], b: readonly number[]) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

    const behind = new Map<Element, [number, number, number]>();
    const backgroundOf = (el: Element): [number, number, number] => {
      let found = behind.get(el);
      if (!found) {
        found = rgbOf(getComputedStyle(el).backgroundColor) ?? (el.parentElement ? backgroundOf(el.parentElement) : [255, 255, 255]);
        behind.set(el, found);
      }
      return found;
    };

    // a generic name says nothing when the stack goes on to name a real font
    const GENERIC = /^(serif|sans-serif|monospace|system-ui|ui-[a-z-]+|-apple-system|blinkmacsystemfont|cursive|fantasy)$/i;
    const familyOf = (stack: string): string | null => {
      const names = stack.split(",").map((n) => n.trim().replace(/["']/g, "")).filter(Boolean);
      return names.find((n) => !GENERIC.test(n)) ?? names[0] ?? null;
    };

    // Every run of text a visitor can see, with how it is set.
    type Run = { chars: number; size: number; weight: number; family: string | null; color: [number, number, number] | null; background: [number, number, number]; left: number; right: number };
    const runs: Run[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = (node.textContent ?? "").trim();
      const el = node.parentElement;
      if (!value || !el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      // nothing drawn, or parked outside the window (carousels, skip links)
      if (box.width < 2 || box.height < 2 || box.right <= 0 || box.left >= window.innerWidth) continue;
      const style = getComputedStyle(el);
      runs.push({
        chars: value.length,
        size: parseFloat(style.fontSize) || 16,
        weight: parseInt(style.fontWeight, 10) || 400,
        family: familyOf(style.fontFamily),
        color: rgbOf(style.color),
        background: backgroundOf(el),
        left: box.left,
        right: box.right,
      });
    }

    /** The value carried by the most characters. */
    const most = <T>(key: (run: Run) => string | null, value: (run: Run) => T): T | null => {
      const totals = new Map<string, { chars: number; value: T }>();
      for (const run of runs) {
        const k = key(run);
        if (k === null) continue;
        const entry = totals.get(k) ?? { chars: 0, value: value(run) };
        entry.chars += run.chars;
        totals.set(k, entry);
      }
      return [...totals.values()].sort((a, b) => b.chars - a.chars)[0]?.value ?? null;
    };

    const bodySize = most((r) => String(r.size), (r) => r.size) ?? 16;
    const bodyRun = most((r) => r.family, (r) => r);
    // under 1.1 to 1 the colour found behind the text is not the one it sits on (a picture, a layer beside it)
    const readable = runs.filter((r) => r.color && contrast(r.color, r.background) >= 1.1);
    // white and the off-whites of a page's cards and bands are one background, or a dark footer outvotes them all
    const shades: { of: number[]; runs: Run[]; chars: number }[] = [];
    for (const run of [...readable].sort((a, b) => b.chars - a.chars)) {
      let shade = shades.find((s) => Math.hypot(...s.of.map((v, i) => v - run.background[i]!)) < 28);
      if (!shade) shades.push((shade = { of: run.background, runs: [], chars: 0 }));
      shade.runs.push(run);
      shade.chars += run.chars;
    }
    const page = shades.sort((a, b) => b.chars - a.chars)[0];
    const textColor = page && most((r) => (page.runs.includes(r) ? String(r.color) : null), (r) => r.color!);
    const colors = page && textColor ? [css(page.of), css(textColor)] : null;
    // the headline is what is set largest, whatever its tag; a lone big number or icon is not one
    const heading = runs.filter((r) => r.chars >= 8 && r.size >= bodySize * 1.2).sort((a, b) => b.size - a.size || b.chars - a.chars)[0] ?? null;

    /** The edge that all but 5 percent of the text is inside of. */
    const edge = (values: { at: number; chars: number }[], share: number) => {
      values.sort((a, b) => a.at - b.at);
      let left = values.reduce((n, v) => n + v.chars, 0) * share;
      return values.find((v) => (left -= v.chars) <= 0)?.at ?? null;
    };
    const start = edge(runs.map((r) => ({ at: Math.max(r.left, 0), chars: r.chars })), 0.05);
    const end = edge(runs.map((r) => ({ at: Math.min(r.right, window.innerWidth), chars: r.chars })), 0.95);

    const getNodeDepth = (node: Node): number => {
      let depth = 0;
      if (node.hasChildNodes()) {
        node.childNodes.forEach((child) => {
          depth = Math.max(depth, getNodeDepth(child));
        });
      }
      return depth + 1;
    };

    const text = document.body.innerText || "";

    return {
      domDepth: getNodeDepth(document.body),
      nodeCount: document.getElementsByTagName("*").length,
      pageHeight: document.body.scrollHeight,
      mainContentWidth: start === null || end === null ? null : Math.round(end - start),
      headingFont: { family: heading?.family ?? null, weight: heading?.weight ?? null },
      bodyFont: { family: bodyRun?.family ?? null, weight: bodyRun?.weight ?? null },
      headingSize: heading?.size ?? null,
      bodySize,
      typographyRatio: heading ? parseFloat((heading.size / bodySize).toFixed(2)) : 1,
      interactiveElements: document.querySelectorAll("button, a, input").length,
      dominantColors: colors ?? [],
      hints: {
        articles: document.querySelectorAll("article").length,
        codeBlocks: document.querySelectorAll("pre").length,
        priceMatches: (text.match(/[$€£]\s?\d[\d.,]*/g) ?? []).length,
        cartControls: Array.from(document.querySelectorAll("a, button")).filter((el) =>
          /(add to (cart|bag|basket)|view (cart|bag|basket)|shopping (cart|bag|basket))/i.test(
            `${el.getAttribute("aria-label") ?? ""} ${(el as HTMLElement).innerText ?? ""}`,
          ),
        ).length,
        forms: document.querySelectorAll("form").length,
        headings: document.querySelectorAll("h1, h2, h3").length,
        images: document.querySelectorAll("img, picture, video").length,
        links: document.querySelectorAll("a").length,
        words: text.split(/\s+/).filter(Boolean).length,
      },
      docHeight: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
      textSample: text.slice(0, 500),
      text,
    };
  });
}
