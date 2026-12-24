import { Schema } from "effect";
import type { HarvestDiagnostics, PageLink, SignalProfile } from "@core/domain/types";
import { HarvestError } from "@core/errors/harvest";

/**
 * The messages between the server (Bun) and the capture runner (Node).
 * One JSON object per line in each direction. The runner exists because
 * Playwright cannot drive a browser from inside Bun on every platform.
 */
export const RunnerRequest = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("capture"),
    id: Schema.String,
    url: Schema.String,
    /** The server's span, so the runner's spans join its trace. */
    trace: Schema.optional(Schema.Struct({ traceId: Schema.String, spanId: Schema.String, sampled: Schema.Boolean })),
  }),
  /** Read the page's menu links; answered with `{ links: PageLink[] }`. */
  Schema.Struct({
    type: Schema.Literal("links"),
    id: Schema.String,
    url: Schema.String,
    trace: Schema.optional(Schema.Struct({ traceId: Schema.String, spanId: Schema.String, sampled: Schema.Boolean })),
  }),
  /** Stop a capture; the runner sends nothing back for it. */
  Schema.Struct({ type: Schema.Literal("cancel"), id: Schema.String }),
]);
export type RunnerRequest = typeof RunnerRequest.Type;

type SiteSnapshot = import("@core/domain/types").SiteSnapshot;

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
    readonly links?: readonly PageLink[];
    readonly text?: string;
    readonly sections?: NonNullable<SiteSnapshot["sections"]>;
    readonly look?: NonNullable<SiteSnapshot["look"]>;
  };
  readonly paths: { readonly screenshotRelative: string; readonly screenshotAbsolute: string; readonly videoAbsolute?: string };
  readonly diagnostics: HarvestDiagnostics;
}

export interface WireLinksSuccess {
  readonly links: PageLink[];
}

/**
 * Progress while a capture runs, then its result. The envelope and the error are
 * decoded; the progress and success payloads are built by this same code base.
 */
export const RunnerMessage = Schema.Union([
  Schema.Struct({ id: Schema.String, progress: Schema.Unknown }),
  Schema.Struct({
    id: Schema.String,
    result: Schema.Union([
      Schema.Struct({ _tag: Schema.Literal("Ok"), value: Schema.Unknown }),
      Schema.Struct({ _tag: Schema.Literal("Err"), error: HarvestError }),
    ]),
  }),
]);
