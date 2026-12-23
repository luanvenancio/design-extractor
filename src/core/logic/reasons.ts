/** Plain words for a degraded reason code, as the details panel shows it. */
const REASON_TEXT: Record<string, string> = {
  network_never_idle: "The page kept loading in the background",
  bot_challenge: "The site showed a bot check instead of the page",
  no_title: "The page has no title",
  no_h1: "No large heading was found, so heading font and type scale are unreliable",
  screenshot_truncated: "The screenshot was cut at 10,000 px",
  blank_screenshot: "The screenshot is almost a single colour",
};

export const reasonText = (code: string): string => {
  if (REASON_TEXT[code]) return REASON_TEXT[code];
  if (code.startsWith("http_")) return `The server answered ${code.slice(5)}`;
  return code;
};

/** Plain words for why an attempt produced no capture. The raw cause stays available next to it. */
export const failureText = (errorType: string, cause: string): string => {
  if (errorType === "Interrupted") return "The server stopped before this capture finished.";
  if (errorType === "BrowserCrashed") return "The browser stopped while capturing this page.";
  if (errorType === "RunnerFailed") return "The capture process stopped while capturing this page.";
  if (errorType === "DomExtractionFailed") return "The page loaded but could not be read.";
  if (errorType === "MediaCaptureFailed") return "The page loaded but no screenshot could be taken.";
  if (/HTTP_RESPONSE_CODE_FAILURE/.test(cause)) return "The server answered with an error and no page.";
  if (/TOO_MANY_REDIRECTS/.test(cause)) return "The address redirects in a loop.";
  if (/NAME_NOT_RESOLVED/.test(cause)) return "The address could not be found.";
  if (/CERT|SSL/.test(cause)) return "The site's security certificate is not valid.";
  if (/CONNECTION_REFUSED|CONNECTION_RESET|ADDRESS_UNREACHABLE/.test(cause)) return "The site refused the connection.";
  if (/Timeout|TIMED_OUT|exceeded/i.test(cause)) return "The page did not respond within 20 seconds.";
  return "The page could not be captured.";
};
