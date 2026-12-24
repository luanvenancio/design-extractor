import type { RawSection } from "../logic/sections";
import type { RawLook } from "../logic/look";

export type SearchResultItem = {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly designDescription: string | null;
  readonly image: string;
  readonly similarity: number;
};

/** Cheap counts from the page that the page-type rules read. Optional: captures made before they existed have none. */
export type PageHints = {
  readonly articles: number;
  readonly codeBlocks: number;
  readonly priceMatches: number;
  readonly cartControls: number;
  readonly forms: number;
  readonly headings: number;
  readonly images: number;
  readonly links: number;
  readonly words: number;
};

export type SignalProfile = {
  readonly hints?: PageHints;
  readonly domDepth: number;
  readonly nodeCount: number;
  readonly pageHeight: number;
  readonly mainContentWidth: number | null;
  readonly typographyRatio: number;
  /** In CSS pixels. Missing on captures read before the visible text was measured: their fonts and colours came from <h1> and <body>. */
  readonly headingSize?: number | null;
  readonly bodySize?: number;
  readonly interactiveElements: number;
  readonly dominantColors: readonly string[];
  readonly headingFont: {
    readonly family: string | null;
    readonly weight: number | null;
  };
  readonly bodyFont: {
    readonly family: string | null;
    readonly weight: number | null;
  };
};

/** A link found in a page's header, navigation or footer: a candidate for another page of the site. */
export type PageLink = {
  /** Absolute address. */
  readonly href: string;
  readonly text: string;
};

export type SiteSnapshot = {
  readonly id: string;
  readonly url: string;
  readonly timestamp: Date;
  readonly meta: {
    readonly title: string;
    readonly seoDescription: string | null;
  };
  readonly signals: SignalProfile;
  readonly designDescription: string;
  readonly screenshotPath?: string;
  readonly videoPath?: string;
  /** What the page says, as visible text; missing on captures made before it was kept. */
  readonly text?: string;
  /** Left out of the content hash: a menu that changes does not make a new version. */
  readonly links?: readonly PageLink[];
  /** The page's blocks, one after another; missing on captures made before they were read. */
  readonly sections?: readonly RawSection[];
  /** How the page is shaped; missing on captures made before it was measured. Left out of the content hash. */
  readonly look?: RawLook;
};

export type ProcessingStage =
  | "CAPTURE"
  | "CAPTURE_EXTRACT"
  | "CAPTURE_NAVIGATE"
  | "CAPTURE_SCREENSHOT"
  | "CAPTURE_VIDEO"
  | "DESCRIPTION_GENERATION"
  | "EMBEDDING_GENERATION"
  | "PERSISTENCE";

export interface PipelineError {
  stage: ProcessingStage;
  message: string;
  retryable: boolean;
  cause?: unknown;
}

/** What the harvester saw while capturing. The verdict (status, reasons) is made from these in core/logic/assess.ts. */
export type HarvestDiagnostics = {
  /** The address after redirects. */
  readonly finalUrl: string;
  readonly httpStatus: number | null;
  readonly networkWentIdle: boolean;
  readonly blockPageText: boolean;
  /** Height of the whole page in CSS pixels, before the screenshot was cut. */
  readonly pageHeight: number;
  /** Pixel size of the stored screenshot, and the device scale it was taken at. */
  readonly screenshotWidth: number;
  readonly screenshotHeight: number;
  readonly captureScale: number;
  readonly screenshotExtension: string;
  readonly durationMs: number;
  readonly attempts: number;
};
