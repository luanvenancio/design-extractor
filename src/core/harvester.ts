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

interface HarvestContext {
  page: Page;
  url: string;
  snapshot: SiteSnapshot;
}

export class Harvester {
  private browser: Browser | null = null;

  async init() {
    this.browser = await chromium.launch({ headless: true });
  }

  async close() {
    if (this.browser) await this.browser.close();
  }

  async capture(url: string): Promise<Result<SiteSnapshot, PipelineError>> {
    if (!this.browser) await this.init();

    const context = await this.browser!.newContext();
    const page = await context.newPage();

    const initialContext: HarvestContext = {
      page,
      url,
      snapshot: {
        id: randomUUID(),
        url,
        timestamp: new Date(),
        meta: { title: "", seoDescription: null },
        signals: {} as any,
        designDescription: "",
      },
    };

    const result = await AsyncPipeline.start(initialContext)
      .chain(this.stepNavigate)
      .chain(this.stepExtractData)
      .tap(this.stepScreenshot)
      .execute();

    await context.close();

    if (result.ok) return ok(result.value.snapshot);
    return result;
  }
  private stepNavigate = async (
    ctx: HarvestContext
  ): Promise<Result<HarvestContext, PipelineError>> => {
    try {
      await ctx.page.goto(ctx.url, {
        waitUntil: "domcontentloaded",
        timeout: 15000,
      });
      return ok(ctx);
    } catch (e) {
      return err({
        stage: "CAPTURE_NAVIGATE",
        message: e instanceof Error ? e.message : "Navigation timeout or error",
        retryable: true,
      });
    }
  };

  private stepExtractData = async (
    ctx: HarvestContext
  ): Promise<Result<HarvestContext, PipelineError>> => {
    try {
      const signals = await this.extractSignals(ctx.page);
      const title = await ctx.page.title();
      const seoDescription = await ctx.page
        .locator('meta[name="description"]')
        .getAttribute("content");

      ctx.snapshot.signals = signals;
      ctx.snapshot.meta.title = title;
      ctx.snapshot.meta.seoDescription = seoDescription;

      return ok(ctx);
    } catch (e) {
      return err({
        stage: "CAPTURE_EXTRACT",
        message: "Failed to extract signals from DOM",
        retryable: false,
      });
    }
  };

  private stepScreenshot = async (ctx: HarvestContext): Promise<void> => {
    const filename = `${ctx.snapshot.id}.png`;
    const filepath = `public/uploads/${filename}`;

    await ctx.page.screenshot({
      path: filepath,
      type: "png",
      fullPage: true,
      timeout: 10000,
    });

    ctx.snapshot.screenshotPath = `/uploads/${filename}`;
  };

  private async extractSignals(page: Page): Promise<SignalProfile> {
    return page.evaluate(() => {
      const getStyle = (el: Element | null, prop: string) =>
        el ? window.getComputedStyle(el).getPropertyValue(prop) : "";

      const h1 = document.querySelector("h1");
      const body = document.querySelector("body");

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
        typographyRatio: parseFloat((h1Size / bodySize).toFixed(2)),
        interactiveElements:
          document.querySelectorAll("button, a, input").length,
        dominantColors: [bgColor, color],
      };
    });
  }
}
