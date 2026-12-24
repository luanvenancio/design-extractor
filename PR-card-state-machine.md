# Give the capturing card one state machine, and fix broken card states

Base: `capture-panel` (not yet in `master`). Branch: `t3/canvas-card-state-machine`.

## State machine

`web/src/lib/card-machine.ts` says where the card of a capture being made is:
`waiting`, `visiting`, `reading`, `leaving`, `gone`. `GeneratingCard` draws what it says.

## Fixes

- A picture that will not load is now a plate saying "No picture", from the first failed try. The card was invisible.
- A queued job says "Waiting". It said "Loading" with a progress bar.
- With the server unreachable, the card dims and says "Connection lost", and recovers on reconnect.
- After a cancelled "Capture again", the next one plays over the card. It appeared as a second card.
- A failed card gives its reason two lines, at the same card height.
- "Nothing changed since … Not saved." is "Unchanged since 23 Dec 2026"; the toast still says it in full.
- A capturing or failed card names the page (host and path), so pages of one site read apart.
- During "Capture again" the card keeps the old title and badges.
- International domains read as written ("münchen.de"); ones mixing Latin with another alphabet stay encoded.
- A long address is cut in the middle, so the domain's end stays.
- A title is never cut inside an emoji.
- An older version's line starts with its date.
- The "Blocked" caption nobody could see at the end of a capture is gone.

## Card labels

- The picture carries only "Blocked" and, on the first card of a site, its page count. "Partial" is left to the details panel.
- The number of versions is in the line under the title; the hover pill is gone.
- Labels on the picture keep one size on screen at any zoom.
- The hover button says "Add to set" or "Added" and opens the list of sets. No set stays chosen after adding, or after a set is closed. Inside an open set it still adds or removes directly.

## Hover cost

Moving onto a card no longer re-renders the canvas: the hover button holds that state itself
(`HoverLayer`). Main-thread time per card crossed, against `capture-panel`: 1,000 cards
16.9 → 7.8 ms, 520 cards 12.1 → 7.7 ms. Headless Edge; not measured on a display.

## Typing cost

A key typed in the bar no longer re-renders the canvas (`TypedText`). Main-thread time per key with
1,000 cards: about 11 → 4 ms, the same as with 20.

## Cut cards and page load

- On a card that runs off the bottom, the Add button sits at the screen's edge, and above the search bar only when the bar would cover it. The shade has no edge under it.
- Refreshing no longer flashes white in dev, shows "100%" or the empty-library placeholder first, or swaps fonts.
- A card's first picture appears without a fade; a sharper one still fades in over it.

## Corners and the foot of a card

- The corner stays 8 screen pixels at 100% and above (it grew to 24 px at 300%). Pictures are now square textures; corner pieces in the canvas's colour are drawn over the cards in view.
- The count of pages is a pill at the bottom left, on the line of the card's button, and lifted with it on a cut card.
- PixiJS no longer hit-tests the canvas's sprites on every pointer move.
- With 1,000 cards, engine time per frame is about where it was: zoom and pan p95 3–4.5 ms (headless).

## Checked

- `bun test src/`: 527 pass. `tsc -b`: clean.
- States driven in headless Edge through a mock server; one real capture of two addresses.
- ESLint: 5 more `react-hooks/refs` errors, the same kind the files already have (52 before).
- Not checked: motion by eye; "Capture again" cancelled against the real server.
