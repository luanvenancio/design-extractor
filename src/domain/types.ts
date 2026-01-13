export type Result<T, E = Error> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export const ok = <T>(v: T): Result<T, never> => ({ ok: true, value: v });
export const err = <E>(e: E): Result<never, E> => ({ ok: false, error: e });

export interface FontProfile {
  family: string | null;
  weight: number | null;
}

export interface SignalProfile {
  domDepth: number;
  nodeCount: number;
  pageHeight: number;
  mainContentWidth: number | null;
  headingFont: FontProfile;
  bodyFont: FontProfile;
  typographyRatio: number;
  interactiveElements: number;
  dominantColors: string[];
}

export interface SiteMetadata {
  title: string;
  seoDescription: string | null;
  favicon?: string;
}

export interface SiteSnapshot {
  id: string;
  url: string;
  timestamp: Date;
  meta: SiteMetadata;
  signals: SignalProfile;
  designDescription: string;
  visualStyleTags?: string[];
  screenshotPath?: string;
  videoPath?: string;
}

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
