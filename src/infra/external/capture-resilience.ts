import { Duration, Effect, Schedule } from "effect";
import { NavigationTimeout, isRetryableHarvestError, type HarvestError } from "@core/errors/harvest";

export const CAPTURE_TIMEOUT_MS = 20_000;
export const MAX_CAPTURE_ATTEMPTS = 3;

export const captureRetrySchedule = Schedule.exponential(Duration.millis(250), 2).pipe(Schedule.jittered);

export interface CaptureResilienceOptions {
  readonly url: string;
  readonly timeoutMs?: number;
}

/**
 * Applies the capture timeout + retry policy to a single capture attempt.
 * A timeout is reported as a "NavigationTimeout", which the retry loop
 * already treats as retryable.
 */
export const withCaptureResilience = <A, R>(
  attempt: Effect.Effect<A, HarvestError, R>,
  options: CaptureResilienceOptions,
): Effect.Effect<A, HarvestError, R> =>
  attempt.pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(options.timeoutMs ?? CAPTURE_TIMEOUT_MS),
      orElse: () =>
        Effect.fail<HarvestError>(
          new NavigationTimeout({ url: options.url, detail: `Timeout: the attempt exceeded ${options.timeoutMs ?? CAPTURE_TIMEOUT_MS} ms` }),
        ),
    }),
    Effect.retry({
      schedule: captureRetrySchedule,
      times: MAX_CAPTURE_ATTEMPTS - 1,
      while: isRetryableHarvestError,
    }),
  );
