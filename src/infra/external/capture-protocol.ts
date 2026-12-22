import type { HarvestDiagnostics, SignalProfile } from "@core/domain/types";
import type { HarvestError } from "@core/errors/domain";
import type { CaptureProgress } from "@core/domain/progress";

/**
 * The messages between the server (Bun) and the capture runner (Node).
 * One JSON object per line in each direction. The runner exists because
 * Playwright cannot drive a browser from inside Bun on every platform.
 */
export interface RunnerRequest {
  readonly id: string;
  readonly url: string;
}

/** A harvest error as it crosses the process boundary: the cause is text, not an Error. */
export type WireHarvestError = Omit<HarvestError, "cause"> & { readonly cause?: string };

export interface WireCaptureSuccess {
  readonly snapshot: {
    readonly id: string;
    readonly url: string;
    /** ISO 8601 */
    readonly timestamp: string;
    readonly meta: { readonly title: string; readonly seoDescription: string | null };
    readonly signals: SignalProfile;
    readonly designDescription: string;
    readonly screenshotPath?: string;
  };
  readonly paths: { readonly screenshotRelative: string; readonly screenshotAbsolute: string };
  readonly diagnostics: HarvestDiagnostics;
}

/** Sent while a capture runs, before its response. */
export interface RunnerProgress {
  readonly id: string;
  readonly progress: CaptureProgress;
}

export type RunnerMessage = RunnerResponse | RunnerProgress;

export type RunnerResponse =
  | { readonly id: string; readonly result: { readonly _tag: "Ok"; readonly value: WireCaptureSuccess } }
  | { readonly id: string; readonly result: { readonly _tag: "Err"; readonly error: WireHarvestError } };
