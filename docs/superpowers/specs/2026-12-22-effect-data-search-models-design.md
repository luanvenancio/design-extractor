# Database, search and models on Effect

Status: waiting for approval.

## Why

The capture path and HTTP API run on Effect; the database code, search and the models do not. Two patterns side by side is how search came to call the models without the one-at-a-time permit.

## Goals

- One pattern for anything that touches the database, files, models or network: it returns an Effect with typed errors.
- Search and the models are services with layers, wired in the composition root.
- `src/shared/result.ts` is gone.
- Model inference runs one at a time, whoever asks, with no way for a caller to skip the permit.
- The model worker stops rescanning the library per capture, and a capture saved while being cancelled wakes it.

## Non-goals and constraints

- No change to behaviour, API paths, status codes, response shapes, SQL results, schema or ranking.
- No new package, no ORM. `effect` 4.2.1, `@types/bun` 1.3.5.
- `src/core/logic` stays plain functions, and so does pure code elsewhere (`interpretQuery`, `parseLabels`, `diffVersions`, `collapse` maths, scoring).
- The web app and MCP server are untouched.
- Never touch `data/`.

## Approaches

- **A.** Every repository becomes a `Context.Service` with its own layer. Most uniform; every test has to build layers, and it adds wiring nobody swaps.
- **B (picked, needs your approval).** Repositories and queries stay factories or functions that take `db`, and return Effects. Only Search and Models become services with layers, plus one layer that owns the database. This is what the goal asks for, with less churn.
- **C.** `effect/sql` (part of `effect`), over our own small Bun SQLite driver or the `@effect/sql-sqlite-bun` package. Checked 2026-12-22 with a throwaway: a driver of about 30 lines works. Rewrites about 70 query sites, and multi-statement functions need explicit transactions. Not picked: the goal is to wrap the existing SQL.

## Design

**Queries.** One helper, `query(operation, run)`, wraps synchronous `bun:sqlite` code and fails with `DatabaseError`. Each exported function is one `query` around its whole body, so transactions and multi-statement reads stay synchronous and atomic. Private helpers stay plain.

**Errors** are `Schema.TaggedError` classes: `DatabaseError`, `StorageError` (blob and picture files), `EnrichmentFailed`, and for models `ModelLoadFailed`, `ModelUnavailable`, `InferenceFailed`. At the HTTP edge a database or storage error becomes a defect, so it still answers 500 as a thrown error does today.

**Models service.** Owns lazy loading (retry on next use after a failed load), the permit and the typed errors. The Transformers.js adapter underneath is a plain wrapper that throws. Loading the two pipelines is not under the permit; inference is.

**Search service.** `search` and `similar` ("More like this"). A model that cannot load or fails still means a words-only search.

**Composition root.** Layers for the database (closes it on release), Models, Search, Harvester and the queue, in one `ManagedRuntime`. Shutdown order is unchanged: queue, runner, database.

**Model worker.** Reads the list of captures lacking results in one query per pass, and starts a new pass when woken, so newest still goes first. It checks a capture still exists before working on it. The wake after a save moves inside the uninterruptible save.

## What you could notice

- A search during a large backfill can wait for the inference in progress before its own, up to once for words and once for looks. The semaphore serves waiters in order, so search is not starved. This is the fix, and it costs that wait.
- `bun run reprocess` runs model inference one at a time instead of three at once.

## Testing

Existing tests keep their assertions; only how they call the code changes (and `Result` checks in the adapter test become thrown-error checks). New tests: search waits for the permit and goes next; model load failure falls back to words and retries; database failure answers 500; cancel during save wakes the worker; a deleted capture gets no results.

## Left alone

`src/shared/pipe.ts` has no importers but was not part of the request. `sharp` work in `screenshot.ts` stays Promise-based and is wrapped where called.
