import { Duration, Effect, Schedule } from "effect";
import { NavigationTimeout, isRetryableHarvestError, type HarvestError } from "@core/errors/harvest";

export const CAPTURE_TIMEOUT_MS = 20_000;
export const MAX_CAPTURE_ATTEMPTS = 3;

export const captureRetrySchedule = Schedule.exponential(Duration.millis(250), 2).pipe(Schedule.jittered);

/** The network, not the page: trying again at once would only fail again. */
const NETWORK_DOWN = /ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_NETWORK_ACCESS_DENIED|ERR_NAME_RESOLUTION_FAILED|ERR_PROXY_CONNECTION_FAILED|ERR_CONNECTION_(RESET|CLOSED|TIMED_OUT)|ERR_EMPTY_RESPONSE/;
/** Waits before the second and third attempt. With three 60 s attempts they stay inside the runner's deadline. */
const NETWORK_WAITS = [Duration.seconds(5), Duration.seconds(15)];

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
  Effect.suspend(() => {
    let failed = 0;
    return attempt.pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(options.timeoutMs ?? CAPTURE_TIMEOUT_MS),
      orElse: () =>
        Effect.fail<HarvestError>(
          new NavigationTimeout({ url: options.url, detail: `Timeout: the attempt exceeded ${options.timeoutMs ?? CAPTURE_TIMEOUT_MS} ms` }),
        ),
    }),
    Effect.tapError((error) => {
      const wait = NETWORK_WAITS[failed++];
      return wait && NETWORK_DOWN.test(error.detail) ? Effect.sleep(wait) : Effect.void;
    }),
    Effect.retry({
      schedule: captureRetrySchedule,
      times: MAX_CAPTURE_ATTEMPTS - 1,
      while: isRetryableHarvestError,
    }),
  );
  });
