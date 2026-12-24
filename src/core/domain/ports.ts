import type { Effect } from "effect";
import type { ProgressSink } from "./progress";
import type { HarvestDiagnostics, PageLink, SiteSnapshot } from "./types";
import type { AiError } from "../errors/domain";
import type { HarvestError } from "../errors/harvest";

export interface Captured {
  readonly snapshot: SiteSnapshot;
  readonly paths: {
    readonly screenshotRelative: string;
    readonly screenshotAbsolute: string;
    /** A short recording of the page being scrolled; missing when none could be made. */
    readonly videoAbsolute?: string;
  };
  readonly diagnostics: HarvestDiagnostics;
}

export interface IHarvester {
  /**
   * Captures a full snapshot of a URL including DOM signals,
   * screenshots, and video recordings. Interrupting it closes the page.
   */
  capture(url: string, onProgress?: ProgressSink): Effect.Effect<Captured, HarvestError>;

  /**
   * The links of the page's menus, from a short visit: no scrolling, no screenshot.
   * Fails when the page answers with an error status or cannot be read.
   */
  links(url: string): Effect.Effect<PageLink[], HarvestError>;
}

/** The models, as the rest of the program sees them. */
export interface IModels {
  /** Loads the models if needed; false when they cannot be loaded now. */
  readonly ready: Effect.Effect<boolean>;
  readonly embedText: (text: string) => Effect.Effect<number[], AiError>;
  /** A sentence as a vector in the same space as embedImage, so the two can be compared. */
  readonly embedForImages: (text: string) => Effect.Effect<number[], AiError>;
  /** The top of a screenshot as a vector in the image model's space (unit length). */
  readonly embedImage: (imagePath: string) => Effect.Effect<number[], AiError>;
}
