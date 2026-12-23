import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { Effect } from "effect";
import type { Captured, IHarvester } from "@core/domain/ports";
import type { ProgressSink } from "@core/domain/progress";
import type { PageHints, PageLink, SignalProfile } from "@core/domain/types";
import { BrowserCrashed, BrowserInitFailed, DomExtractionFailed, NavigationFailed, NavigationTimeout, detailOf, type HarvestError } from "@core/errors/harvest";
import { BLOCK_PAGE_PATTERN, MAX_SCREENSHOT_HEIGHT } from "@core/logic/assess";
import { acquireScoped, type ManagedResource } from "./browser-resource";
import { withCaptureResilience } from "./capture-resilience";
import { makeBrowserHolder, type BrowserHolder } from "./browser-holder";
import { classifyStepError, type CaptureStep } from "./classify";

export const PAGE_WIDTH = 1280;
/** Screenshots are taken at this device scale: a 1280 px page is stored 2560 px wide. */
export const CAPTURE_SCALE = 2;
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

      return withCaptureResilience(attempt, { url, timeoutMs: ATTEMPT_TIMEOUT_MS }).pipe(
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
    const getStyle = (el: Element | null, prop: string): string =>
      el ? window.getComputedStyle(el).getPropertyValue(prop) : "";

    const parseFontWeight = (weight: string): number | null => {
      if (!weight) return null;
      if (weight === "normal") return 400;
      if (weight === "bold") return 700;
      const num = parseInt(weight, 10);
      return isNaN(num) ? null : num;
    };

    const family = (el: Element | null): string | null =>
      getStyle(el, "font-family")?.split(",")[0]?.trim().replace(/"/g, "") || null;

    const h1 = document.querySelector("h1");
    const body = document.querySelector("body");
    const mainElement = document.querySelector("main, article, #main, #content, .main, .content");

    const h1Size = parseFloat(getStyle(h1, "font-size")) || 16;
    const bodySize = parseFloat(getStyle(body, "font-size")) || 16;

    const getNodeDepth = (node: Node): number => {
      let depth = 0;
      if (node.hasChildNodes()) {
        node.childNodes.forEach((child) => {
          depth = Math.max(depth, getNodeDepth(child));
        });
      }
      return depth + 1;
    };

    const bgColor = getStyle(body, "background-color") || "#ffffff";
    const color = getStyle(body, "color") || "#000000";
    const text = document.body.innerText || "";

    return {
      domDepth: getNodeDepth(document.body),
      nodeCount: document.getElementsByTagName("*").length,
      pageHeight: document.body.scrollHeight,
      mainContentWidth: mainElement ? mainElement.getBoundingClientRect().width : null,
      headingFont: { family: family(h1), weight: parseFontWeight(getStyle(h1, "font-weight")) },
      bodyFont: { family: family(body), weight: parseFontWeight(getStyle(body, "font-weight")) },
      typographyRatio: parseFloat((h1Size / bodySize).toFixed(2)),
      interactiveElements: document.querySelectorAll("button, a, input").length,
      dominantColors: [bgColor, color],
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
