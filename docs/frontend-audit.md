# Frontend reliability audit (23 Dec 2026, commit e235d3f plus uncommitted changes)

**Scope:** everything in `web/src` except the vendored `components/ui`, `components/reui` and the
throwaway `variants/`. CSS was not reviewed. Server code was not reviewed.

**How to read it:** "Reproduced" means a headless Edge run against the Vite dev server with a fake
API showed it. "Read" means it comes from the code alone and has not been run.

## Findings

**Fixed after the audit (step 1):** 1, 2, 5, 6, 7 and 8, checked by `web/bench/reliability-check.mjs`.
**Fixed in step 3:** 4 and 10, with `web/src/lib/library-machine.ts`. Step 2 (finding 3) is still open.
**Fixed in step 4:** 9, 11, 12, 13 and 14 (14 was confirmed first: blank cards after a lost context,
an empty canvas without WebGL).

### High

| # | Problem | Where | Evidence |
|---|---|---|---|
| 1 | With the Delete dialog open, arrow keys step to another capture underneath, and Escape closes the whole panel as well as the dialog. The canvas key handler does not know a dialog is open. | `canvas/CanvasView.tsx` (`onKey`) | Reproduced |
| 2 | Delete clicked before the history arrives (or after it failed) says "It is the only capture of this address... the card goes from the canvas", even with other versions. `count={mine?.count ?? 1}` treats unknown as one. | `components/CapturePanel.tsx` | Reproduced |
| 3 | A job can go backwards. `/api/jobs` is a snapshot, and applying it over newer socket messages brings a cancelled or finished job back, leaving a card that never finishes until a reconnect. | `lib/api.ts` (`syncJobs`, `upsert`) | Reproduced (cancelled job) |
| 4 | When the library fails to load, the canvas shows the empty-library welcome ("Paste a link anywhere"). Nothing retries while the socket stays up. | `lib/api.ts`, `CanvasView.tsx` | Reproduced |
| 5 | No error boundary: one exception while rendering blanks the whole app. | `main.tsx` | Read |

### Medium

| # | Problem | Where | Evidence |
|---|---|---|---|
| 6 | Links typed in the bar are cleared before the server answers, so a refused or failed request loses them. | `canvas/OmniBar.tsx` (capture row) | Reproduced |
| 7 | "Copy text" while a newly chosen option loads copies the previous option's text. The error message is also copyable as if it were the brief. | `components/SendToAI.tsx` | Reproduced (stale text) |
| 8 | A failed "Try again" or "Remove" on a failed capture says nothing and closes the panel. | `CanvasView.tsx` | Reproduced (retry) |
| 9 | A card picture that fails to load is not asked for again until the zoom calls for another width, so the card stays blank. | `canvas/gpu.ts` (`onArrive`) | Reproduced |
| 10 | List refreshes have no order: a slower, older answer can replace a newer one (a deleted card returns). | `lib/api.ts` (`refresh`) | Read |
| 11 | Deleting an older version that a search brought up leaves its card in the results: `extra` is only cleared with the search. | `CanvasView.tsx` | Read |
| 12 | Links pasted or dropped while an earlier batch is still being sent are ignored without a message. | `CanvasView.tsx` (`addLinks`) | Read |
| 13 | Downloads and "Copy screenshot" do not check the response, so a zip can hold an error body as `screenshot.jpg`. | `lib/export.ts` | Read |
| 14 | A WebGL failure or context loss has no handling: an empty canvas, or black cards for large pictures uploaded in strips. | `canvas/gpu.ts` | Read, least certain |

### Low

- "Copied ..." is shown even when the clipboard refuses (`CapturePanel.tsx`, `copy`).
- A note still being typed is lost if the tab closes, since it saves on blur or unmount.
- A press at the canvas edge released outside it, after under 4 px, leaves the drag set (`engine.ts`).
- `SitePages.tsx` (uncommitted) imports the throwaway `variants/` folder, which is untracked.
  Committing one without the other breaks the build.

### What holds up

Late answers are already ignored in the capture details, history and site pages. The card
animation, picture loading and zoom code cancel their timers and requests. Layout and site
ordering are pure and tested.

## Where a state machine helps

| Area | Verdict | Fixes |
|---|---|---|
| Jobs: queued, running, then done, failed, unchanged or cancelled | **Yes, the best case.** A reducer for socket messages and snapshots that never moves a job backwards and remembers removed ones. | 3 |
| Library: loading, ready, failed, stale | **Yes, small.** Same pattern as search, with a request number. | 4, 10 |
| Anything fetched for the panel (history, brief, detail) | **One shared type** (`loading`, `ready`, `failed`, keyed by what was asked for), so "unknown" cannot read as a value. | 2, 7 |
| Who has the keyboard: canvas, full page, dialog | **A single rule, not a machine:** the canvas ignores keys while a dialog is open. | 1 |
| Import status | No. It is derived from server data; make it a pure function and test it. | none |
| Camera, drag, springs, card animation | No. They are continuous motion, not a set of states. | none |

Findings 5, 6, 8, 9, 11, 12, 13 and 14 need ordinary fixes, not machines.

## Guard rails

- **No frontend behaviour tests.** The tests cover pure functions only. The reproduction script for
  this audit is a starting point for a few browser tests.
- **No CI.** `bun test` does not type-check `web/`, so a type error there passes the tests.
- **Lint fails** in `web/` (72 problems), so a new one is easy to miss. Most are refs read during
  render in the canvas.

## Suggested order

1. **Small fixes, high value:** 1, 2, 5, 6, 8, 7.
2. **Job reducer** (3), with tests and mutation tests.
3. **Library load reducer** (4, 10).
4. **Remaining medium items:** 9, 11, 12, 13, then look into 14.
5. **Guard rails:** browser tests for the above, and one check command (tests, types) run in CI.
