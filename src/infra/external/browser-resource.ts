import { Effect, Scope } from "effect";
import { BrowserInitFailed, detailOf, type HarvestError } from "@core/errors/harvest";

/**
 * Playwright-agnostic acquire/release pair. Kept generic (no Playwright
 * import here) so the resource-lifecycle logic — acquire once, release
 * exactly once, release runs even on failure/interruption — can be unit
 * tested with a fake resource, without a real browser or network.
 */
export interface ManagedResource<T> {
  readonly acquire: () => Promise<T>;
  readonly release: (resource: T) => Promise<void>;
}

/**
 * A release failure must never crash the effect that's tearing things
 * down — it's logged-and-swallowed (Effect.catchCause) rather than
 * propagated, matching how the previous implementation only ever
 * best-effort closed the browser context.
 */
export const acquireScoped = <T>(
  resource: ManagedResource<T>,
  onFailure: (cause: unknown) => HarvestError = (cause) => new BrowserInitFailed({ url: "", detail: detailOf(cause) }),
): Effect.Effect<T, HarvestError, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: resource.acquire,
      catch: onFailure,
    }),
    (value) => Effect.promise(() => resource.release(value)).pipe(Effect.catchCause((cause) => Effect.logWarning("Releasing a resource failed", cause))),
  );
