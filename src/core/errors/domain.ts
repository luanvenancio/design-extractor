import type { HarvestError } from "./harvest";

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
