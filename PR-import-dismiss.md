# Let a finished import be dismissed, and clear a clean one itself

Follow-up to #10.

## Why

Against a server started before #10, `GET /api/queue` has no `since`. Dismiss did nothing, and "Saved N links" showed an arrow that opened nothing.

## What changes

- Dismiss works without `since`: the import is then told apart by how many links it had.
- The arrow is hidden, and the heading is not pressable, when there is nothing to open.
- A finish with no failures clears after 8 seconds. The timer waits while the pointer or keyboard is on it, or it is open. A finish with failures stays until dismissed.

## Deploying

Restart the server so it sends `since`. Without it the "Just saved" and "Didn't load" lists stay empty.

## Checked

- Web type check.
- In headless Edge against an older server (reads only): no empty arrow, Dismiss and auto-dismiss work, including after a reload.
- Against a new server with local test pages: a saved row moves the canvas to its card; a clean finish is still there after 4 seconds, and gone 9 seconds after being closed.
