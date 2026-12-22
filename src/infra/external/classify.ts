import {
  BrowserCrashed, DomExtractionFailed, MediaCaptureFailed, NavigationFailed, NavigationTimeout,
  detailOf, type HarvestError,
} from "@core/errors/harvest";

export type CaptureStep = "navigate" | "extract" | "screenshot";

/** Causes where the address itself is the problem, so another attempt cannot help. */
const PERMANENT_NAVIGATION_FAILURE =
  /ERR_NAME_NOT_RESOLVED|ERR_CERT_|ERR_SSL_|ERR_CONNECTION_REFUSED|ERR_ADDRESS_UNREACHABLE|ERR_INVALID_URL|ERR_UNSAFE_PORT|ERR_HTTP_RESPONSE_CODE_FAILURE|ERR_TOO_MANY_REDIRECTS/;

/** Names a failed step. A browser that is gone explains everything that failed with it. */
export const classifyStepError = (cause: unknown, step: CaptureStep, browserConnected: boolean, url: string): HarvestError => {
  const at = { url, detail: detailOf(cause) };
  if (!browserConnected) return new BrowserCrashed(at);
  if (step === "extract") return new DomExtractionFailed(at);
  if (step === "screenshot") return new MediaCaptureFailed(at);
  return PERMANENT_NAVIGATION_FAILURE.test(at.detail) ? new NavigationFailed(at) : new NavigationTimeout(at);
};
