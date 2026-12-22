import { describe, expect, it } from "bun:test";
import { Effect, Either, Fiber, Ref, TestClock, TestContext } from "effect";
import type { HarvestError } from "@core/errors/domain";
import { MAX_CAPTURE_ATTEMPTS, withCaptureResilience } from "./capture-resilience";

const navigationTimeout = (snapshotId: string): HarvestError => ({
  type: "NavigationTimeout",
  url: "https://example.com",
  snapshotId,
});

const browserInitFailed: HarvestError = {
  type: "BrowserInitFailed",
  cause: new Error("no chromium binary"),
};

describe("withCaptureResilience", () => {
  it("succeeds without retrying when the attempt succeeds on the first try", async () => {
    const counter = await Ref.make(0).pipe(Effect.runPromise);

    const result = await Effect.runPromise(
      withCaptureResilience(Ref.updateAndGet(counter, (n) => n + 1).pipe(Effect.as("ok" as const)), {
        url: "https://example.com",
        snapshotId: "s1",
      }),
    );

    expect(result).toBe("ok");
    expect(await Effect.runPromise(Ref.get(counter))).toBe(1);
  });

  it("retries a NavigationTimeout with backoff, up to MAX_CAPTURE_ATTEMPTS, then gives up", async () => {
    const program = Effect.gen(function* () {
      const counter = yield* Ref.make(0);
      const attempt = Ref.updateAndGet(counter, (n) => n + 1).pipe(
        Effect.flatMap((n) => Effect.fail(navigationTimeout(`s${n}`))),
      );

      const fiber = yield* Effect.fork(
        withCaptureResilience(attempt, { url: "https://example.com", snapshotId: "s0" }).pipe(Effect.either),
      );

      // The backoff schedule tops out at a couple of seconds even with
      // jitter; a generous virtual jump guarantees every retry delay has
      // elapsed, without the test ever waiting on real wall-clock time.
      yield* TestClock.adjust("1 minute");

      const either = yield* Fiber.join(fiber);
      const attempts = yield* Ref.get(counter);
      return { either, attempts };
    }).pipe(Effect.provide(TestContext.TestContext));

    const { either, attempts } = await Effect.runPromise(program);

    expect(attempts).toBe(MAX_CAPTURE_ATTEMPTS);
    expect(Either.isLeft(either)).toBe(true);
    if (Either.isLeft(either)) {
      expect(either.left.type).toBe("NavigationTimeout");
    }
  });

  it("does not retry a non-retryable HarvestError", async () => {
    const program = Effect.gen(function* () {
      const counter = yield* Ref.make(0);
      const attempt = Ref.updateAndGet(counter, (n) => n + 1).pipe(
        Effect.flatMap(() => Effect.fail(browserInitFailed)),
      );

      const either = yield* withCaptureResilience(attempt, {
        url: "https://example.com",
        snapshotId: "s0",
      }).pipe(Effect.either);
      const attempts = yield* Ref.get(counter);
      return { either, attempts };
    }).pipe(Effect.provide(TestContext.TestContext));

    const { either, attempts } = await Effect.runPromise(program);

    expect(attempts).toBe(1);
    expect(Either.isLeft(either)).toBe(true);
    if (Either.isLeft(either)) {
      expect(either.left.type).toBe("BrowserInitFailed");
    }
  });

  it("treats an attempt that never settles as a retryable timeout, then gives up after MAX_CAPTURE_ATTEMPTS", async () => {
    const program = Effect.gen(function* () {
      const counter = yield* Ref.make(0);
      const neverSettles = Ref.updateAndGet(counter, (n) => n + 1).pipe(
        Effect.flatMap(() => Effect.sleep("1 hour")),
        Effect.as("unreachable" as const),
      );

      const fiber = yield* Effect.fork(
        withCaptureResilience(neverSettles, {
          url: "https://example.com",
          snapshotId: "s0",
          timeoutMs: 50,
        }).pipe(Effect.either),
      );

      yield* TestClock.adjust("1 minute");

      const either = yield* Fiber.join(fiber);
      const attempts = yield* Ref.get(counter);
      return { either, attempts };
    }).pipe(Effect.provide(TestContext.TestContext));

    const { either, attempts } = await Effect.runPromise(program);

    expect(attempts).toBe(MAX_CAPTURE_ATTEMPTS);
    expect(Either.isLeft(either)).toBe(true);
    if (Either.isLeft(either)) {
      expect(either.left.type).toBe("NavigationTimeout");
    }
  });
});
