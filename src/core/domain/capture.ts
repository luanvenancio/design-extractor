/**
 * Domain types for the local-first storage core (ADR-1/2/3/4/5/6/7 in
 * specs/nucleo-do-produto). Three physically separate concerns:
 *
 *  - Capture: the immutable original. Never regenerated. Losing it means
 *    losing that moment of that site forever.
 *  - Enrichment: derived from a Capture by a model/heuristic. Deleting all
 *    rows of this kind and re-running the producer must reproduce them
 *    (modulo the producer's own determinism).
 *  - Annotation: the user's own words. Never touched by regeneration.
 */

export type CaptureStatus = "complete" | "partial" | "blocked";

export interface BoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CaptureRegion {
  readonly name: string; // "nav" | "hero" | "checkout" | "footer" | ... — open vocabulary, heuristic-assigned
  readonly boundingBox: BoundingBox;
  readonly domPath: string;
}

export interface Capture {
  readonly id: string;
  readonly url: string;
  readonly urlRaw: string;
  readonly contentHash: string;
  readonly capturedAt: number;
  readonly status: CaptureStatus;
  readonly degradedReasons: readonly string[];
  readonly screenshotAsset: string;
  readonly videoAsset: string | null;
  readonly domAsset: string;
  /** Pixel size of the stored screenshot file, and the device scale it was taken at (2 = 2560 px for a 1280 px page). */
  readonly screenshotWidth: number;
  readonly screenshotHeight: number;
  readonly captureScale: number;
  /** How long the capture took and what the server answered; null when unknown. */
  readonly durationMs: number | null;
  readonly httpStatus: number | null;
  readonly regions: readonly CaptureRegion[];
}

export type EnrichmentKind =
  | "signals"
  | "design_description"
  | "text_embedding"
  | "visual_embedding"
  | "visual_tags"
  | "page_text"
  | "color_palette"
  | "layout_metrics"
  | "sections"
  | "look";

export interface Enrichment<TPayload = unknown> {
  readonly captureId: string;
  readonly kind: EnrichmentKind;
  readonly producer: string;
  readonly producerVersion: string;
  readonly createdAt: number;
  readonly payload: TPayload;
}

export interface Annotation {
  readonly captureId: string;
  readonly key: string;
  readonly value: string;
  readonly createdAt: number;
}

export const STATUS_FILTERS = ["complete", "partial", "blocked", "failed"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const PAGE_TYPES = ["saas", "brand", "ecommerce", "editorial", "docs", "portfolio", "apps", "other"] as const;
export type PageType = (typeof PAGE_TYPES)[number];

export interface FontSignal {
  readonly family: string | null;
  readonly weight: number | null;
}

/** What the DOM says about a capture. Holds everything the canvas list needs, so listing never reads a blob. */
export interface SignalsPayload {
  readonly title: string;
  readonly seoDescription: string | null;
  readonly pageHeight: number;
  readonly mainContentWidth: number | null;
  readonly headingFont: FontSignal;
  readonly bodyFont: FontSignal;
  readonly domDepth: number;
  readonly nodeCount: number;
  readonly typographyRatio: number;
  /** See SignalProfile: missing on older captures. */
  readonly headingSize?: number | null;
  readonly bodySize?: number;
  /** How many blocks the page was cut into; missing on captures made before they were read. */
  readonly sectionCount?: number;
  /** The page's shape was measured; missing on captures made before it was. */
  readonly lookRead?: true;
  readonly interactiveElements: number;
  readonly dominantColors: readonly string[];
  readonly pageType: PageType | null;
}

/** One colour of the screenshot. x and y are fractions of the card picture (the top of the page, at most 1.7 times as tall as wide). */
export interface PaletteColor {
  readonly hex: string;
  readonly share: number;
  readonly x: number;
  readonly y: number;
}

export interface ColorPalettePayload {
  readonly colors: readonly PaletteColor[];
  readonly buckets: readonly ("light" | "dark" | "mixed")[];
  readonly meanLuminance: number;
}

export interface EmbeddingPayload {
  readonly dimensions: number;
  readonly vector: readonly number[];
}

export interface VisualTagsPayload {
  readonly tags: readonly string[];
}

/** Why a capture is not "complete". The words for each code live in core/logic/reasons.ts. */
export type DegradedReason =
  | "network_never_idle"
  | "bot_challenge"
  | "no_title"
  | "no_h1"
  | "screenshot_truncated"
  | "blank_screenshot"
  | `http_${number}`;

/** An attempt that produced no capture. Kept so a failure survives a reload and can be retried or removed. */
export interface CaptureFailure {
  readonly id: string;
  readonly url: string;
  readonly urlRaw: string;
  readonly attemptedAt: number;
  readonly durationMs: number;
  readonly errorType: string;
  readonly cause: string;
  readonly attempts: number;
}

/** The tagger dropped because nearly all it said was "dark theme", of light pages too. Its stored tags are ignored. */
export const RETIRED_TAGGER = "clip-vit-base-patch32";
