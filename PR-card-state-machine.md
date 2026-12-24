# Give the capturing card one state machine, and fix four broken card states

Base: `capture-panel` (not yet in `master`). Branch: `t3/canvas-card-state-machine`.

## State machine

`web/src/lib/card-machine.ts` says where the card of a capture being made is:
`waiting`, `visiting`, `reading`, `leaving`, `gone`. `GeneratingCard` draws what it says.

## Fixes

- A picture that will not load is now a plate saying "No picture", from the first failed try. The card was invisible.
- A queued job says "Waiting". It said "Loading" with a progress bar.
- With the server unreachable, the card dims and says "Connection lost", and recovers on reconnect.
- After a cancelled "Capture again", the next one plays over the card. It appeared as a second card.

## Checked

- `bun test src/`: 512 pass. `tsc -b`: clean.
- States driven in headless Edge through a mock server; one real capture of two addresses.
- ESLint: 4 more `react-hooks/refs` errors, the same kind the files already have (52 before).
- Not checked: motion by eye; "Capture again" cancelled against the real server.
