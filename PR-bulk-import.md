# Tell a large import from the search bar

## Why

Adding many links put one card per link on the canvas: a wall of blank tiles with unreadable text, and no summary, pause or place to deal with failures.

## What changes

- **More than 6 links:** the search bar reports the import. No job cards are drawn, and finished pages appear on the canvas. Six or fewer behave as before.
- **In the bar:** how far it is (and time left, once a few pages have finished), pause and resume, and the page being visited with its live picture and step.
- **Opened:** pages that didn't load (retry, open, remove with undo), pages being captured and how many wait, and the last three saved (click to go to one on the canvas).
- **Finished:** "Saved N links", or "N pages didn't load", until dismissed.
- `GET /api/queue` adds `since`, when the current import was asked for. It is additive.
- The focus border of the bar now lights only while the field is being typed in, not when a button inside the panel has focus.
- The dev-only queue variant harness is removed.

## Deploying

Restart the server. An older server sends no `since`, and the failed and just-saved lists stay empty.

## Checked

- Web type check and `bun test src/infra/queue` (30 pass).
- In headless Edge, 15 links from a local test site with one broken: capturing, pause, reload while paused, resume, one failure and 14 saved, remove then undo, dismiss, and two links afterwards showing as cards.

## Not checked

- Retry against the server.
- An import of hundreds of links.
- How the animations feel, by eye.

## Known limits

- After a page is reloaded, retrying a failed page can drop older failures from the bar's list. They stay on the canvas as failed cards.
- "Just saved" and the failed list are worked out from `since`, not from a record of which links belong to the import.
- Choosing folders from a bookmarks file is not part of this.
