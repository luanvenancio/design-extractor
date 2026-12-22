import { z } from "zod";

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  /** Where the library lives: the database, the content-addressed blobs, derived pictures. One folder, copy it to move. */
  DATA_DIR: z.string().default("data"),
  CAPTURE_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(3),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type Env = z.infer<typeof EnvSchema>;

export const loadEnv = (source: Record<string, string | undefined> = process.env): Env => EnvSchema.parse(source);
