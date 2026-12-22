import { Duration, Effect, Schedule } from "effect";
import type { HarvestError } from "@core/errors/domain";

export const CAPTURE_TIMEOUT_MS = 20_000;
export const MAX_CAPTURE_ATTEMPTS = 3;

/**
 * Only navigation timeouts are worth retrying — they're the one HarvestError
 * variant caused by transient conditions (slow network, momentary server
 * hiccup). BrowserInitFailed/DomExtractionFailed/MediaCaptureFailed indicate
 * a systemic or logic problem that retrying won't fix.
 */
export const isRetryableHarvestError = (error: HarvestError): boolean =>
  error.type === "NavigationTimeout";

export const captureRetrySchedule: Schedule.Schedule<unknown> = Schedule.exponential(
  Duration.millis(250),
  2,
).pipe(Schedule.jittered, Schedule.intersect(Schedule.recurs(MAX_CAPTURE_ATTEMPTS - 1)));

export interface CaptureResilienceOptions {
  readonly url: string;
  readonly snapshotId: string;
  readonly timeoutMs?: number;
}

/**
 * Applies the capture timeout + retry policy to a single capture attempt.
 * A timeout is reported as the same "NavigationTimeout" shape the rest of
 * the domain already treats as retryable (see src/worker.ts), so this
 * function's own retry loop picks it up without a second error taxonomy.
 */
export const withCaptureResilience = <A, R>(
  attempt: Effect.Effect<A, HarvestError, R>,
  options: CaptureResilienceOptions,
): Effect.Effect<A, HarvestError, R> =>
  attempt.pipe(
    Effect.timeoutFail({
      duration: Duration.millis(options.timeoutMs ?? CAPTURE_TIMEOUT_MS),
      onTimeout: (): HarvestError => ({
        type: "NavigationTimeout",
        url: options.url,
        snapshotId: options.snapshotId,
      }),
    }),
    Effect.retry({
      schedule: captureRetrySchedule,
      while: isRetryableHarvestError,
    }),
  );
