export type Result<T, E = Error> =
  | { ok: true; value: T }
  | { ok: false; error: E };

export const ok = <T>(v: T): Result<T, never> => ({ ok: true, value: v });
export const err = <E>(e: E): Result<never, E> => ({ ok: false, error: e });

export interface SignalProfile {
  domDepth: number;
  nodeCount: number;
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
  screenshotPath?: string;
}

export type ProcessingStage =
  | "CAPTURE"
  | "CAPTURE_NAVIGATE"
  | "CAPTURE_EXTRACT"
  | "DESCRIPTION_GENERATION"
  | "EMBEDDING_GENERATION"
  | "PERSISTENCE";

export interface PipelineError {
  stage: ProcessingStage;
  message: string;
  retryable: boolean;
  cause?: unknown;
}
