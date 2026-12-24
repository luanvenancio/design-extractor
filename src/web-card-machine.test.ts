import { describe, expect, it } from "bun:test";
import { cardFor, cardReducer, type CardEvent, type CardState } from "../web/src/lib/card-machine";

const states = {
  waiting: { at: "waiting" },
  loading: { at: "visiting", step: { stage: "loading" } },
  extracting: { at: "visiting", step: { stage: "extracting" } },
  reading: { at: "reading", captureId: "c1" },
  failed: { at: "leaving", why: "failed" },
  unchanged: { at: "leaving", why: "unchanged", capturedAt: 7 },
  gone: { at: "gone" },
} satisfies Record<string, CardState>;
type Name = keyof typeof states;
const names = Object.keys(states) as Name[];

/** What each event does in each state. A state missing from `to` must not change. */
const open = (to: CardState): Partial<Record<Name, CardState>> => ({ waiting: to, loading: to, extracting: to });
const table: [string, CardEvent, Partial<Record<Name, CardState>>][] = [
  ["queued again", { type: "job", job: { state: "queued" } }, { loading: states.waiting, extracting: states.waiting }],
  ["running", { type: "job", job: { state: "running" } }, { waiting: states.loading }],
  ["done", { type: "job", job: { state: "done", captureId: "c1" } }, open(states.reading)],
  ["failed", { type: "job", job: { state: "failed" } }, open(states.failed)],
  ["unchanged", { type: "job", job: { state: "unchanged", capturedAt: 7 } }, open(states.unchanged)],
  ["cancelled", { type: "job", job: { state: "cancelled" } }, Object.fromEntries(names.filter((n) => n !== "gone").map((n) => [n, states.gone]))],
  ["a step", { type: "step", step: { stage: "extracting" } }, { waiting: states.extracting, loading: states.extracting, extracting: states.extracting }],
  ["played", { type: "played" }, { reading: states.gone, failed: states.gone, unchanged: states.gone }],
];

describe("cardReducer", () => {
  for (const [name, event, to] of table)
    for (const from of names)
      it(`${name} while ${from}`, () => {
        const before: CardState = states[from];
        const after = cardReducer(before, event);
        if (to[from] && from in to) expect(after).toEqual(to[from]!);
        // the same object, so React does not render again
        else expect(after).toBe(before);
      });

  it("a card starts where its job already is", () => {
    expect(cardFor({ state: "queued" })).toEqual(states.waiting);
    expect(cardFor({ state: "running" })).toEqual(states.loading);
    expect(cardFor({ state: "done", captureId: "c1" })).toEqual(states.reading);
    expect(cardFor({ state: "failed" })).toEqual(states.failed);
  });
});
