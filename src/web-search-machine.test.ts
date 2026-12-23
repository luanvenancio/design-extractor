import { describe, expect, it } from "bun:test";
import { idle, isActive, isSearching, isSlow, searchReducer, shown, type SearchEvent, type SearchState } from "../web/src/lib/search-machine";

type S = SearchState<string>;
const states = {
  idle: { at: "idle", seq: 5 },
  searching: { at: "searching", seq: 5, slow: false },
  slow: { at: "searching", seq: 5, slow: true },
  results: { at: "results", seq: 5, results: "old" },
  similar: { at: "similar", seq: 5, behind: null },
  similarOverResults: { at: "similar", seq: 5, behind: "old" },
} satisfies Record<string, S>;
type Name = keyof typeof states;
const names = Object.keys(states) as Name[];

/** What each event does in each state. A state missing from `to` must not change. */
const table: [string, SearchEvent<string>, Partial<Record<Name, S>>][] = [
  ["search", { type: "search" }, all({ at: "searching", seq: 6, slow: false })],
  ["clear", { type: "clear" }, all({ at: "idle", seq: 6 })],
  [
    "similar",
    { type: "similar" },
    {
      ...all({ at: "similar", seq: 6, behind: null }),
      results: { at: "similar", seq: 6, behind: "old" },
      similarOverResults: { at: "similar", seq: 6, behind: "old" },
    },
  ],
  ["slow", { type: "slow", seq: 5 }, { searching: { at: "searching", seq: 5, slow: true } }],
  ["found", { type: "found", seq: 5, results: "new" }, { searching: { at: "results", seq: 5, results: "new" }, slow: { at: "results", seq: 5, results: "new" } }],
  ["failed", { type: "failed", seq: 5 }, { searching: { at: "idle", seq: 5 }, slow: { at: "idle", seq: 5 } }],
  [
    "similarFound",
    { type: "similarFound", seq: 5, results: "new" },
    { similar: { at: "results", seq: 5, results: "new" }, similarOverResults: { at: "results", seq: 5, results: "new" } },
  ],
  ["similarNothing", { type: "similarNothing", seq: 5 }, { similar: { at: "idle", seq: 5 }, similarOverResults: { at: "results", seq: 5, results: "old" } }],
];

function all(to: S): Record<Name, S> {
  return { idle: to, searching: to, slow: to, results: to, similar: to, similarOverResults: to };
}

describe("search states", () => {
  for (const [label, event, to] of table) {
    for (const name of names) {
      const next = to[name];
      it(`${label} in ${name} ${next ? "moves to " + next.at : "changes nothing"}`, () => {
        const before: S = states[name];
        const after = searchReducer(before, event);
        if (next) expect(after).toEqual(next);
        else expect(after).toBe(before);
      });
    }
  }

  it("starts idle", () => {
    expect(idle).toEqual({ at: "idle", seq: 0 });
  });

  it("ignores every answer and timer meant for another request", () => {
    for (const [, event] of table) {
      if (!("seq" in event)) continue;
      for (const name of names) {
        for (const seq of [4, 6]) expect(searchReducer(states[name], { ...event, seq })).toBe(states[name]);
      }
    }
  });

  it("changes nothing when the slow timer fires twice", () => {
    expect(searchReducer(states.slow, { type: "slow", seq: 5 })).toBe(states.slow);
  });

  it("does not stay searching when 'more like this' interrupts a search and finds nothing", () => {
    let s: S = searchReducer<string>(idle, { type: "search" });
    s = searchReducer(s, { type: "similar" });
    s = searchReducer(s, { type: "similarNothing", seq: s.seq });
    expect([s.at, isSearching(s), isActive(s)]).toEqual(["idle", false, false]);
  });
});

describe("what a state shows", () => {
  const view = (s: S) => [isSearching(s), isSlow(s), isActive(s), shown(s)];
  const expected: Record<Name, unknown[]> = {
    idle: [false, false, false, null],
    searching: [true, false, true, null],
    slow: [true, true, true, null],
    results: [false, false, true, "old"],
    similar: [false, false, false, null],
    similarOverResults: [false, false, true, "old"],
  };
  for (const name of names) it(name, () => expect<unknown[]>(view(states[name])).toEqual(expected[name]));
});
