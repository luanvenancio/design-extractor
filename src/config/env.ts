import path from "path";
import { z } from "zod";

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  /** The interface listened on. The API has no login, so only this machine unless set otherwise. */
  HOST: z.string().default("127.0.0.1"),
  /** Where the library lives: the database, the content-addressed blobs, derived pictures. One folder, copy it to move. */
  DATA_DIR: z.string().default("data"),
  /** Where the search models are kept, once downloaded. Unset: a "models" folder inside DATA_DIR. */
  MODELS_DIR: z.string().optional(),
  /** The capture runner, already built, to be run with this same program. Unset: built from source and run with Node. */
  CAPTURE_RUNNER: z.string().optional(),
  CAPTURE_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(3),
  /** Where traces, metrics and logs are sent (OTLP/HTTP). Unset: nothing is sent. */
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type Env = z.infer<typeof EnvSchema>;

export const modelsDirOf = (env: Pick<Env, "DATA_DIR" | "MODELS_DIR">) => path.resolve(env.MODELS_DIR ?? path.join(env.DATA_DIR, "models"));

export const loadEnv = (source: Record<string, string | undefined> = process.env): Env => EnvSchema.parse(source);
