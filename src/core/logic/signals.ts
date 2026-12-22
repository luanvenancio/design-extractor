import type { CaptureStatus, SignalsPayload } from "../domain/capture";
import type { SiteSnapshot } from "../domain/types";
import { classifyPageType } from "./page-type";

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
  headingFont: snapshot.signals.headingFont,
  bodyFont: snapshot.signals.bodyFont,
  domDepth: snapshot.signals.domDepth,
  nodeCount: snapshot.signals.nodeCount,
  typographyRatio: snapshot.signals.typographyRatio,
  interactiveElements: snapshot.signals.interactiveElements,
  dominantColors: snapshot.signals.dominantColors,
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

export const SIGNALS_PRODUCER = { producer: "dom-signals", version: "v2" } as const;
