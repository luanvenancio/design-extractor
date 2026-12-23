# Search lifecycle as a state machine

**Why:** the search lifecycle was spread over `useState`s and a sequence ref in `CanvasView`, so
invalid combinations could be written. One: "More like this" during a search cancelled it and
left `searching` set.

**Approaches:** a typed reducer with no library (picked: four states, easy to test); XState
(a dependency and a new concept for so few states); fixing only the bug (leaves the cause).

**Design:** `web/src/lib/search-machine.ts`, pure. States `idle`, `searching` (+`slow`),
`results`, `similar` (+`behind`, the results still on screen). Every state has `seq`; an answer
or timer for another `seq` returns the same object, which is how `CanvasView` knows to ignore
it. Timers, fetches, camera and input text stay in `CanvasView`.

**Tests:** every state and event pair in `src/web-search-machine.test.ts`; Stryker on the
reducer only (`bun run test:mutation`), running `bun test` as its command.

**The list builder (added after):** `web/src/lib/omni-list.ts` returns the sections and rows as
data, in order; `OmniBar` draws them and says what each runs. Tests in
`src/web-omni-list.test.ts`, and Stryker covers this file too.

**Not included:** the import states, open/close and chip focus.
