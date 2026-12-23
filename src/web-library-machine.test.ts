import { describe, expect, it } from "bun:test";
import { libraryReducer, loading, retryIn, view, type LibraryEvent, type LibraryState } from "../web/src/lib/library-machine";

type S = LibraryState<string>;
const loaded = (seq: number, ...items: string[]): LibraryEvent<string> => ({ type: "loaded", seq, items });
const failed = (seq: number, error = "down"): LibraryEvent<string> => ({ type: "failed", seq, error });
const run = (...events: LibraryEvent<string>[]) => events.reduce<S>(libraryReducer, loading);

describe("library states", () => {
  it("starts loading", () => {
    expect(loading).toEqual({ at: "loading", seq: 0 });
  });

  it("is ready with what was loaded", () => {
    expect(run(loaded(1, "a"))).toEqual({ at: "ready", seq: 1, items: ["a"] });
  });

  it("has failed when nothing was ever loaded", () => {
    expect(run(failed(1))).toEqual({ at: "failed", seq: 1, error: "down", failures: 1 });
  });

  it("is stale, keeping what it had, when a later load fails", () => {
    expect(run(loaded(1, "a"), failed(2))).toEqual({ at: "stale", seq: 2, items: ["a"], error: "down", failures: 1 });
  });

  it("counts failures in a row and takes the latest reason", () => {
    expect(run(failed(1), failed(2, "gone"))).toEqual({ at: "failed", seq: 2, error: "gone", failures: 2 });
    expect(run(loaded(1, "a"), failed(2), failed(3))).toMatchObject({ at: "stale", failures: 2 });
  });

  it("is ready again after a load works, and starts counting afresh", () => {
    for (const before of [[failed(1)], [loaded(1, "a"), failed(2)]]) {
      const s = run(...before, loaded(3, "b"));
      expect(s).toEqual({ at: "ready", seq: 3, items: ["b"] });
      expect(libraryReducer(s, failed(4))).toMatchObject({ failures: 1 });
    }
  });

  it("ignores an answer to an older request, or the same one twice, in every state", () => {
    const states = [run(loaded(5, "a")), run(failed(5)), run(loaded(4, "a"), failed(5))];
    for (const s of states) {
      for (const seq of [4, 5]) {
        expect(libraryReducer(s, loaded(seq, "old"))).toBe(s);
        expect(libraryReducer(s, failed(seq))).toBe(s);
      }
    }
  });

  it("takes an answer newer than the last applied, though a later request is still out", () => {
    expect(run(loaded(1, "a"), loaded(3, "c"), loaded(2, "b"))).toEqual({ at: "ready", seq: 3, items: ["c"] });
  });
});

describe("what a state shows", () => {
  it("items, whether an answer has come, and what went wrong", () => {
    expect(view(loading)).toEqual({ items: [], loaded: false, error: null });
    expect(view(run(loaded(1, "a")))).toEqual({ items: ["a"], loaded: true, error: null });
    expect(view(run(failed(1)))).toEqual({ items: [], loaded: true, error: "down" });
    expect(view(run(loaded(1, "a"), failed(2)))).toEqual({ items: ["a"], loaded: true, error: "down" });
  });

  it("keeps the same empty list, so nothing that depends on it runs again", () => {
    expect(view<string>(loading).items).toBe(view(run(failed(1))).items);
  });
});

describe("trying again", () => {
  it("is not needed while loads work", () => {
    expect(retryIn(loading)).toBeNull();
    expect(retryIn(run(loaded(1)))).toBeNull();
  });

  it("waits twice as long each time, up to half a minute", () => {
    const after = (n: number) => retryIn(run(...Array.from({ length: n }, (_, i) => failed(i + 1))));
    expect([1, 2, 3, 4, 5, 6].map(after)).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
    expect(retryIn(run(loaded(1), failed(2)))).toBe(2000);
  });
});
