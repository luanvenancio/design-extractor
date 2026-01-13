import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import type {
  SiteSnapshot,
  SignalProfile,
  Result,
  PipelineError,
} from "../domain/types";
import { ok, err } from "../domain/types";
import { randomUUID } from "crypto";
import { AsyncPipeline } from "./pipeline";
import { promises as fs } from "fs";
import path from "path";
import { logger } from "./logger";

interface HarvestContext {
  page: Page;
  url: string;
  snapshot: SiteSnapshot;
}

export class Harvester {
  private browser: Browser | null = null;

  async init() {
    if (this.browser) return;
    logger.info("Initializing Playwright browser...");
    this.browser = await chromium.launch({ headless: true });
    logger.info("Playwright browser initialized.");
  }

  async close() {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }

  async capture(url: string): Promise<Result<SiteSnapshot, PipelineError>> {
    const childLogger = logger.child({ captureUrl: url });
    childLogger.info("Starting new capture process.");

    try {
      await this.init();

      const videoDir = "public/uploads/videos";
      await fs.mkdir(videoDir, { recursive: true });

      const context = await this.browser!.newContext({
        recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
        viewport: { width: 1280, height: 1080 },
      });
      const page = await context.newPage();
      const snapshotId = randomUUID();
      childLogger.info({ snapshotId }, "Context and page created.");

      const initialContext: HarvestContext = {
        page,
        url,
        snapshot: {
          id: snapshotId,
          url,
          timestamp: new Date(),
          meta: { title: "", seoDescription: null },
          signals: {} as any,
          designDescription: "",
        },
      };

      const result = await AsyncPipeline.start(initialContext)
        .chain(this.stepNavigate)
        .chain(this.stepScrollPage)
        .chain(this.stepIsolateAndExtract)
        .chain(this.stepScreenshot)
        .chain(this.stepSaveVideo)
        .execute();

      await context.close();
      childLogger.info({ snapshotId }, "Browser context closed.");

      if (result.ok) {
        childLogger.info({ snapshotId }, "Capture pipeline successful.");
        return ok(result.value.snapshot);
      } else {
        childLogger.error({ error: result.error }, "Capture pipeline failed.");
        return result;
      }
    } catch (e) {
      childLogger.error({ err: e }, "Unhandled error during capture setup.");
      return err({
        stage: "CAPTURE",
        message: "Failed to initialize capture environment.",
        retryable: false,
        cause: e,
      });
    }
  }

  private stepNavigate = async (
    ctx: HarvestContext
  ): Promise<Result<HarvestContext, PipelineError>> => {
    logger.debug({ snapshotId: ctx.snapshot.id }, "Executing step: Navigate");
    try {
      await ctx.page.goto(ctx.url, {
        waitUntil: "networkidle",
        timeout: 20000,
      });
      await ctx.page.waitForTimeout(1000);
      return ok(ctx);
    } catch (e) {
      return err({
        stage: "CAPTURE_NAVIGATE",
        message: e instanceof Error ? e.message : "Navigation timeout or error",
        retryable: true,
        cause: e,
      });
    }
  };

  private stepScrollPage = async (
    ctx: HarvestContext
  ): Promise<Result<HarvestContext, PipelineError>> => {
    logger.debug({ snapshotId: ctx.snapshot.id }, "Executing step: ScrollPage");
    try {
      const scrollSteps = 15;
      const scrollDelay = 150;
      const viewportHeight = ctx.page.viewportSize()?.height || 1080;
      const scrollAmount = viewportHeight * 0.6;

      await ctx.page.mouse.wheel(0, -99999);
      await ctx.page.waitForTimeout(500);

      for (let i = 0; i < scrollSteps; i++) {
        await ctx.page.mouse.wheel(0, scrollAmount);
        await ctx.page.waitForTimeout(scrollDelay);
      }
    } catch (e) {
      logger.warn(
        { snapshotId: ctx.snapshot.id, err: e },
        "Scroll step failed but was ignored."
      );
    }
    return ok(ctx);
  };

  private stepIsolateAndExtract = async (
    ctx: HarvestContext
  ): Promise<Result<HarvestContext, PipelineError>> => {
    logger.debug(
      { snapshotId: ctx.snapshot.id },
      "Executing step: IsolateAndExtract"
    );
    try {
      const content = await ctx.page.content();
      const analysisPage = await ctx.page.context().newPage();
      await analysisPage.setContent(content, { waitUntil: "networkidle" });

      const signals = await this.extractSignals(analysisPage);
      const title = await analysisPage.title();
      const seoDescription = await analysisPage
        .locator('meta[name="description"]')
        .getAttribute("content");

      await analysisPage.close();

      ctx.snapshot.signals = signals;
      ctx.snapshot.meta.title = title;
      ctx.snapshot.meta.seoDescription = seoDescription;

      return ok(ctx);
    } catch (e) {
      return err({
        stage: "CAPTURE_EXTRACT",
        message: "Failed to extract signals from DOM",
        retryable: false,
        cause: e,
      });
    }
  };

  private stepScreenshot = async (
    ctx: HarvestContext
  ): Promise<Result<HarvestContext, PipelineError>> => {
    logger.debug({ snapshotId: ctx.snapshot.id }, "Executing step: Screenshot");
    try {
      const screenshotDir = "public/uploads/screenshots";
      await fs.mkdir(screenshotDir, { recursive: true });
      const filepath = path.join(screenshotDir, `${ctx.snapshot.id}.png`);
      await ctx.page.screenshot({
        path: filepath,
        fullPage: true,
        timeout: 10000,
      });
      ctx.snapshot.screenshotPath = filepath.replace("public", "");
      return ok(ctx);
    } catch (e) {
      return err({
        stage: "CAPTURE_SCREENSHOT",
        message: "Failed to take screenshot",
        retryable: false,
        cause: e,
      });
    }
  };

  private stepSaveVideo = async (
    ctx: HarvestContext
  ): Promise<Result<HarvestContext, PipelineError>> => {
    logger.debug({ snapshotId: ctx.snapshot.id }, "Executing step: SaveVideo");
    try {
      const video = ctx.page.video();
      if (!video) {
        logger.warn(
          { snapshotId: ctx.snapshot.id },
          "No video object found to save."
        );
        return ok(ctx);
      }
      const tempVideoPath = await video.path();
      const finalVideoPath = path.join(
        "public/uploads/videos",
        `${ctx.snapshot.id}.webm`
      );
      await fs.rename(tempVideoPath, finalVideoPath);
      ctx.snapshot.videoPath = finalVideoPath.replace("public", "");
      return ok(ctx);
    } catch (e) {
      return err({
        stage: "CAPTURE_VIDEO",
        message: "Failed to save video",
        retryable: false,
        cause: e,
      });
    }
  };

  private extractSignals(page: Page): Promise<SignalProfile> {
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

      const h1 = document.querySelector("h1");
      const body = document.querySelector("body");
      const mainElement = document.querySelector(
        "main, article, #main, #content, .main, .content"
      );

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

      return {
        domDepth: getNodeDepth(document.body),
        nodeCount: document.getElementsByTagName("*").length,
        pageHeight: document.body.scrollHeight,
        mainContentWidth: mainElement
          ? mainElement.getBoundingClientRect().width
          : null,
        headingFont: {
          family:
            getStyle(h1, "font-family")
              ?.split(",")[0]
              ?.trim()
              .replace(/"/g, "") || null,
          weight: parseFontWeight(getStyle(h1, "font-weight")),
        },
        bodyFont: {
          family:
            getStyle(body, "font-family")
              ?.split(",")[0]
              ?.trim()
              .replace(/"/g, "") || null,
          weight: parseFontWeight(getStyle(body, "font-weight")),
        },
        typographyRatio: parseFloat((h1Size / bodySize).toFixed(2)),
        interactiveElements:
          document.querySelectorAll("button, a, input").length,
        dominantColors: [bgColor, color],
      };
    });
  }
}
