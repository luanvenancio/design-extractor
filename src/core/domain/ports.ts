import type { Effect } from "effect";
import type { Result } from "@shared/result";
import type { ProgressSink } from "./progress";
import type { HarvestDiagnostics, PageLink, SearchResultItem, SiteSnapshot } from "./types";
import type { AiError, AppError } from "../errors/domain";
import type { HarvestError } from "../errors/harvest";

export interface ILogger {
  info(message: string, context?: object): void;
  error(message: string, context?: object): void;
  debug(message: string, context?: object): void;
  warn(message: string, context?: object): void;
}

export interface Captured {
  readonly snapshot: SiteSnapshot;
  readonly paths: {
    readonly screenshotRelative: string;
    readonly screenshotAbsolute: string;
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

export interface IAIService {
  /**
   * Generates vector embeddings for a given string of text.
   */
  generateEmbedding(text: string): Promise<Result<number[], AiError>>;

  /**
   * The top of a screenshot as a vector in the image model's space (unit length).
   */
  embedImage(imagePath: string): Promise<Result<number[], AiError>>;

  /**
   * A sentence as a vector in the same space as embedImage, so the two can be compared.
   */
  embedTextForImages(text: string): Promise<Result<number[], AiError>>;

  /**
   * Classifies an image based on predefined design labels.
   */
  classifyImage(
    imagePath: string,
    threshold?: number,
  ): Promise<Result<string[], AiError>>;
}

export type NotifyPayload =
  | { readonly type: "STATUS"; readonly message: string }
  | { readonly type: "PERCENT"; readonly value: number }
  | { readonly type: "SUCCESS"; readonly siteId: string }
  | { readonly type: "ERROR"; readonly message: string };

export interface INotifier {
  notify(
    jobId: string,
    payload: NotifyPayload,
  ): Promise<Result<void, AppError>>;
}

export interface ISiteRepository {
  save(
    data: SiteSnapshot & {
      readonly embedding: number[];
      readonly designDescription: string;
      readonly visualStyleTags: readonly string[];
    },
  ): Promise<
    Result<
      void,
      {
        readonly type: "DatabaseError";
        readonly operation: string;
        readonly cause: unknown;
      }
    >
  >;

  searchByVector(
    vector: number[],
    threshold: number,
    limit: number,
  ): Promise<
    Result<
      SearchResultItem[],
      {
        readonly type: "DatabaseError";
        readonly operation: string;
        readonly cause: unknown;
      }
    >
  >;
}

export interface IQueuePublisher {
  enqueueCapture(
    url: string,
  ): Promise<
    Result<
      { readonly jobId: string },
      { readonly type: "QueueError"; readonly cause: unknown }
    >
  >;
}
