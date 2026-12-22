import { describe, expect, it } from "bun:test";
import {
  BrowserCrashed, BrowserInitFailed, DomExtractionFailed, MediaCaptureFailed,
  NavigationFailed, NavigationTimeout, RunnerFailed, isRetryableHarvestError,
} from "@core/errors/harvest";
import { failureText } from "@core/logic/reasons";
import { classifyStepError } from "./classify";

const tag = (cause: string, step: "navigate" | "extract" | "screenshot", up = true) =>
  classifyStepError(new Error(cause), step, up, "https://a.example")._tag;

describe("harvest errors", () => {
  it("names each failure truthfully", () => {
    expect(tag("net::ERR_NAME_NOT_RESOLVED", "navigate")).toBe("NavigationFailed");
    expect(tag("Timeout 20000ms exceeded", "navigate")).toBe("NavigationTimeout");
    expect(tag("boom", "extract")).toBe("DomExtractionFailed");
    expect(tag("boom", "screenshot")).toBe("MediaCaptureFailed");
    expect(tag("Target closed", "extract", false)).toBe("BrowserCrashed");
  });

  it("does not call an error answer or a redirect loop a timeout", () => {
    expect(tag("page.goto: net::ERR_HTTP_RESPONSE_CODE_FAILURE at https://a.example/404", "navigate")).toBe("NavigationFailed");
    expect(tag("page.goto: net::ERR_TOO_MANY_REDIRECTS at https://a.example/", "navigate")).toBe("NavigationFailed");
    expect(failureText("NavigationFailed", "net::ERR_HTTP_RESPONSE_CODE_FAILURE")).toBe("The server answered with an error and no page.");
  });

  it("retries only transient failures", () => {
    const retried = [NavigationTimeout, BrowserCrashed, RunnerFailed];
    const final = [NavigationFailed, BrowserInitFailed, DomExtractionFailed, MediaCaptureFailed];
    for (const E of retried) expect(isRetryableHarvestError(new E({ url: "u", detail: "d" }))).toBe(true);
    for (const E of final) expect(isRetryableHarvestError(new E({ url: "u", detail: "d" }))).toBe(false);
  });

  it("says in plain words what broke", () => {
    expect(failureText("BrowserCrashed", "Target closed")).toBe("The browser stopped while capturing this page.");
    expect(failureText("RunnerFailed", "exit 1")).toBe("The capture process stopped while capturing this page.");
    expect(failureText("DomExtractionFailed", "Timeout exceeded")).toBe("The page loaded but could not be read.");
    expect(failureText("MediaCaptureFailed", "boom")).toBe("The page loaded but no screenshot could be taken.");
  });
});
