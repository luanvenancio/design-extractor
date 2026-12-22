import { Schema } from "effect";

/**
 * Why a capture attempt failed. The `_tag` is what gets stored with the failure;
 * the schemas also decode what the capture runner sends across the process boundary.
 */
const fields = { url: Schema.String, detail: Schema.String };

export class NavigationTimeout extends Schema.TaggedError<NavigationTimeout>()("NavigationTimeout", fields) {}
/** The address itself cannot be loaded (unknown host, bad certificate, refused): retrying will not help. */
export class NavigationFailed extends Schema.TaggedError<NavigationFailed>()("NavigationFailed", fields) {}
export class BrowserInitFailed extends Schema.TaggedError<BrowserInitFailed>()("BrowserInitFailed", fields) {}
export class BrowserCrashed extends Schema.TaggedError<BrowserCrashed>()("BrowserCrashed", fields) {}
export class DomExtractionFailed extends Schema.TaggedError<DomExtractionFailed>()("DomExtractionFailed", fields) {}
export class MediaCaptureFailed extends Schema.TaggedError<MediaCaptureFailed>()("MediaCaptureFailed", fields) {}
/** The capture process exited or stopped answering. */
export class RunnerFailed extends Schema.TaggedError<RunnerFailed>()("RunnerFailed", fields) {}

export const HarvestError = Schema.Union([
  NavigationTimeout,
  NavigationFailed,
  BrowserInitFailed,
  BrowserCrashed,
  DomExtractionFailed,
  MediaCaptureFailed,
  RunnerFailed,
]);
export type HarvestError = typeof HarvestError.Type;

/** Only failures caused by passing conditions (slow network, a dead browser or runner) are worth another try. */
export const isRetryableHarvestError = (error: HarvestError): boolean =>
  error._tag === "NavigationTimeout" || error._tag === "BrowserCrashed" || error._tag === "RunnerFailed";

export const detailOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));
