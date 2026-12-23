# Finish captures cut off after their save

## Problem

The capture row and its signals are committed in one transaction. The design description, color palette and search index are written afterwards. A process killed in between (crash, power cut, forced kill) left the capture without them, and nothing filled them in later unless `reprocess` was run.

## Changes

- The background worker runs the two quick producers as well as the model ones, even when the models cannot load.
- The worker also indexes captures that are missing from the search index.
- A result produced by two callers at once is stored once (`INSERT OR IGNORE`) instead of failing on the primary key.
- `createLibrary` takes an optional `loadModels`, so tests do not load the real models.

Existing libraries get any missing results filled in at the next startup.

## Testing

Three new tests, each seen failing before the fix. On the commit alone: 169 tests pass and `tsc --noEmit` passes.

The half-saved state is simulated in the test; a running server was not killed.
