import type { CaptureStatus, DegradedReason } from "../domain/capture";

/** What the harvester observed while capturing. Facts only; the verdict is made here. */
export type CaptureObservations = {
  readonly httpStatus: number | null;
  readonly title: string;
  readonly hasHeading: boolean;
  readonly networkWentIdle: boolean;
  /** Height of the page in CSS pixels, before any cut. */
  readonly pageHeight: number;
  readonly blockPageText: boolean;
  readonly nodeCount: number;
  /** Share of the screenshot covered by its most common colour, 0..1. */
  readonly topColorShare: number;
};

export const MAX_SCREENSHOT_HEIGHT = 10_000;

const BLOCKING_STATUSES = new Set([401, 403, 429]);
/** A block page is small. A big page that happens to say "access denied" somewhere is not one. */
const BLOCK_PAGE_MAX_NODES = 400;
const BLANK_SHARE = 0.97;

/**
 * Turns observations into the status and reasons a capture is stored with.
 *
 *  - blocked: the site answered with a challenge or an auth/throttle status.
 *    The block page is still kept as the capture; it just must not be
 *    mistaken for the site's design.
 *  - partial: it rendered, but something in the list below makes a signal
 *    unreliable.
 *  - complete: nothing to report.
 *
 * These rules are the ones measured on 45 real sites in the prototype
 * (14 complete, 25 partial, 6 blocked), so they are a heuristic, not a proof:
 * a block page that looks like a normal page will pass as complete.
 */
export const assessCapture = (o: CaptureObservations): { status: CaptureStatus; reasons: DegradedReason[] } => {
  const reasons: DegradedReason[] = [];
  if (!o.networkWentIdle) reasons.push("network_never_idle");
  if (o.httpStatus !== null && o.httpStatus >= 400) reasons.push(`http_${o.httpStatus}`);
  const challenged = o.blockPageText && o.nodeCount < BLOCK_PAGE_MAX_NODES;
  if (challenged) reasons.push("bot_challenge");
  if (!o.title) reasons.push("no_title");
  if (!o.hasHeading) reasons.push("no_h1");
  if (o.pageHeight > MAX_SCREENSHOT_HEIGHT) reasons.push("screenshot_truncated");
  if (o.topColorShare > BLANK_SHARE) reasons.push("blank_screenshot");

  const blocked = challenged || (o.httpStatus !== null && BLOCKING_STATUSES.has(o.httpStatus));
  const status: CaptureStatus = blocked ? "blocked" : reasons.length ? "partial" : "complete";
  return { status, reasons };
};

export const BLOCK_PAGE_PATTERN =
  /captcha|are you a robot|access denied|just a moment|attention required|unusual traffic|verify you are (a )?human|pardon our interruption|enable javascript and cookies|request blocked|robot check/i;
