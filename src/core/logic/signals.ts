import type { CaptureStatus, SignalsPayload } from "../domain/capture";
import type { SignalProfile, SiteSnapshot } from "../domain/types";
import { classifyPageType } from "./page-type";

/**
 * The name a designer would use, without what a build tool adds to it:
 * "Geist-2f87df0aa468ec80", "__Inter_Fallback_a1b2c3" and "Inter Variable" are Geist and Inter.
 */
export const fontName = (family: string): string =>
  family
    .replace(/^__(.+?)_[0-9a-f]{6}$/i, "$1")
    .replace(/[-_][0-9a-f]{12,}$/i, "")
    .replace(/_Fallback$/i, "")
    .replace(/_/g, " ")
    .replace(/[\s-]+(var|variable|vf)$/i, "")
    .trim() || family;

const cleanFont = (font: SignalProfile["headingFont"]) => ({ ...font, family: font.family && fontName(font.family) });

/**
 * The one place a stored snapshot becomes a signals payload. Both the
 * capture path and the reprocess producer call it, so a re-derived row is
 * the same row the capture would have written.
 */
export const deriveSignals = (snapshot: SiteSnapshot, status: CaptureStatus = "complete"): SignalsPayload => ({
  title: snapshot.meta.title,
  seoDescription: snapshot.meta.seoDescription,
  pageHeight: snapshot.signals.pageHeight,
  mainContentWidth: snapshot.signals.mainContentWidth,
  headingFont: cleanFont(snapshot.signals.headingFont),
  bodyFont: cleanFont(snapshot.signals.bodyFont),
  ...(snapshot.signals.bodySize !== undefined && { headingSize: snapshot.signals.headingSize ?? null, bodySize: snapshot.signals.bodySize }),
  domDepth: snapshot.signals.domDepth,
  nodeCount: snapshot.signals.nodeCount,
  typographyRatio: snapshot.signals.typographyRatio,
  interactiveElements: snapshot.signals.interactiveElements,
  dominantColors: snapshot.signals.dominantColors,
  ...(snapshot.sections && { sectionCount: snapshot.sections.length }),
  ...(snapshot.look && { lookRead: true as const }),
  ...(snapshot.look?.styled && { lookStyled: true as const }),
  ...(snapshot.look?.fonts?.length && { lookFonts: true as const }),
  // a block page says nothing about the site's design, so it is not given a type
  pageType:
    status === "blocked"
      ? null
      : classifyPageType({
          url: snapshot.url,
          title: snapshot.meta.title,
          seoDescription: snapshot.meta.seoDescription,
          signals: snapshot.signals,
        }),
});

export const SIGNALS_PRODUCER = { producer: "dom-signals", version: "v3" } as const;
