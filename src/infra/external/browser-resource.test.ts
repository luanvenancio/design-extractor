import { describe, expect, it } from "bun:test";
import { Effect, Result } from "effect";
import type { HarvestError } from "@core/errors/domain";
import { acquireScoped, type ManagedResource } from "./browser-resource";

type FakeHandle = { readonly id: string };

const fakeResource = (overrides?: Partial<ManagedResource<FakeHandle>>) => {
  const calls = { acquired: 0, released: 0 };
  const resource: ManagedResource<FakeHandle> = {
    acquire:
      overrides?.acquire ??
      (async () => {
        calls.acquired += 1;
        return { id: "fake-browser" };
      }),
    release:
      overrides?.release ??
      (async () => {
        calls.released += 1;
      }),
  };
  return { resource, calls };
};

describe("acquireScoped", () => {
  it("acquires once and releases once around a successful use", async () => {
    const { resource, calls } = fakeResource();

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* acquireScoped(resource);
          return handle.id;
        }),
      ),
    );

    expect(result).toBe("fake-browser");
    expect(calls.acquired).toBe(1);
    expect(calls.released).toBe(1);
  });

  it("still releases the resource when the effect using it fails", async () => {
    const { resource, calls } = fakeResource();
    const boom: HarvestError = {
      type: "DomExtractionFailed",
      url: "https://example.com",
      snapshotId: "s1",
    };

    const outcome = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* acquireScoped(resource);
          yield* Effect.fail(boom);
        }),
      ).pipe(Effect.result),
    );

    expect(Result.isFailure(outcome)).toBe(true);
    expect(calls.acquired).toBe(1);
    expect(calls.released).toBe(1);
  });

  it("maps an acquire failure to BrowserInitFailed and never calls release", async () => {
    const { resource, calls } = fakeResource({
      acquire: async () => {
        throw new Error("could not launch browser");
      },
    });

    const outcome = await Effect.runPromise(Effect.scoped(acquireScoped(resource)).pipe(Effect.result));

    expect(Result.isFailure(outcome)).toBe(true);
    if (Result.isFailure(outcome)) {
      expect(outcome.failure.type).toBe("BrowserInitFailed");
    }
    expect(calls.released).toBe(0);
  });

  it("swallows a release failure instead of crashing the program", async () => {
    const { resource, calls } = fakeResource({
      release: async () => {
        throw new Error("context.close() rejected");
      },
    });

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* acquireScoped(resource);
          return handle.id;
        }),
      ),
    );

    expect(result).toBe("fake-browser");
    expect(calls.acquired).toBe(1);
  });
});
