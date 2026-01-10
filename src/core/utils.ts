import type { Result } from "../domain/types";
import { ok, err } from "../domain/types";

export function safeJsonParse<T>(json: string): Result<T, Error> {
  try {
    return ok(JSON.parse(json));
  } catch (e) {
    return err(e instanceof Error ? e : new Error("JSON parsing failed"));
  }
}
