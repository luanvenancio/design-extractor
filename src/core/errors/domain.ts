export type HarvestError =
  | {
      readonly type: "NavigationTimeout";
      readonly url: string;
      readonly snapshotId: string;
      readonly cause?: unknown;
    }
  | {
      // the address itself cannot be loaded (unknown host, bad certificate, refused): retrying will not help
      readonly type: "NavigationFailed";
      readonly url: string;
      readonly snapshotId: string;
      readonly cause?: unknown;
    }
  | {
      // the address itself cannot be loaded (unknown host, bad certificate, refused): retrying will not help
      readonly type: "NavigationFailed";
      readonly url: string;
      readonly snapshotId: string;
      readonly cause?: unknown;
    }
  | { readonly type: "BrowserInitFailed"; readonly cause: unknown }
  | {
      readonly type: "DomExtractionFailed";
      readonly url: string;
      readonly snapshotId: string;
      readonly cause?: unknown;
    }
  | {
      readonly type: "MediaCaptureFailed";
      readonly stage: "screenshot" | "video";
      readonly snapshotId: string;
      readonly cause?: unknown;
    };

export type AiError =
  | {
      readonly type: "ModelLoadFailed";
      readonly modelId: string;
      readonly cause: unknown;
    }
  | {
      readonly type: "InferenceFailed";
      readonly task: string;
      readonly input: string;
      readonly cause?: unknown;
    }
  | {
      readonly type: "ServiceDegraded";
      readonly component: "AI";
      readonly message: string;
    };

export type DatabaseError = {
  readonly type: "DatabaseError";
  readonly operation: string;
  readonly cause: unknown;
};

export type InfraError =
  | DatabaseError
  | {
      readonly type: "NotificationError";
      readonly jobId: string;
      readonly cause: unknown;
    };

export type AppError = HarvestError | AiError | InfraError;
