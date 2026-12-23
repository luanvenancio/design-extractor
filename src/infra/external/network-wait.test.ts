import { describe, expect, test } from "bun:test";
import { Effect, Fiber, Ref } from "effect";
import { TestClock } from "effect/testing";
import { NavigationTimeout, type HarvestError } from "@core/errors/harvest";
import { withCaptureResilience } from "./capture-resilience";

const attemptsAfter = (detail: string, seconds: number) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const count = yield* Ref.make(0);
      const attempt = Ref.update(count, (n) => n + 1).pipe(
        Effect.andThen(Effect.fail<HarvestError>(new NavigationTimeout({ url: "https://a.test", detail }))),
      );
      const fiber = yield* Effect.forkChild(Effect.exit(withCaptureResilience(attempt, { url: "https://a.test" })));
      yield* TestClock.adjust(`${seconds} seconds`);
      const n = yield* Ref.get(count);
      yield* Fiber.interrupt(fiber);
      return n;
    }).pipe(Effect.provide(TestClock.layer())),
  );

describe("when the network itself is down", () => {
  test("waits seconds, not milliseconds, before trying again", async () => {
    expect(await attemptsAfter("net::ERR_INTERNET_DISCONNECTED", 4)).toBe(1);
    expect(await attemptsAfter("net::ERR_INTERNET_DISCONNECTED", 30)).toBe(3);
  });
  test("a slow page is still retried quickly", async () => {
    expect(await attemptsAfter("Timeout 20000ms exceeded", 4)).toBe(3);
  });
});
