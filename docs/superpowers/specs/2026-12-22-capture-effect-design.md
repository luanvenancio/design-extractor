# Capture path on Effect, safe for large imports

Status: approved.

## Why

A large bookmarks import is coming. Today, from reading the code (not yet reproduced):

1. After a browser crash every later capture fails until the server restarts.
2. A restart turns every unfinished job, started or not, into an "Interrupted" failure.
3. Shutdown can lose or half-save work: the runner is killed after 5 s, the queue keeps starting jobs, the database can close under a save.
4. A runner that stops answering holds a capture slot for good.
5. Any unrecognized harvest failure is labelled `NavigationTimeout` and retried.
6. Model inference runs inside the capture slots, up to 3 at once.
7. The same link can be queued twice.

## Goals

- An import of hundreds of links runs unattended, and survives browser crashes and restarts.
- The user controls how much runs at once, and can pause, resume and cancel.
- Every failure has a true type, and only transient ones are retried.

## Non-goals

- No change to search, SQL queries or the rules in `src/core/logic`.
- No sync engine. Web app keeps HTTP JSON and WebSocket progress; no Effect in the web bundle.
- MCP server unchanged. No new web UI controls.
- No handling of site rate limits (HTTP 429) beyond the per-site limit.

## Approaches

- **A.** Fix the problems, Effect only in the queue. Smallest; cancellation stops at each `Promise`.
- **B.** Effect through the whole capture path. No new dependencies.
- **C. (picked)** B, plus Effect's process, persisted queue and HTTP API modules. More rewrite and two new packages, chosen for quality.

**Queue (decided):** our own, on the `capture_jobs` table, using Effect's `Queue`, `Semaphore` and `FiberMap`. `PersistedQueue` and `DurableQueue` cannot list, cancel, count or limit per site. `Workflow` with the single-process cluster engine saves each step of a capture, but still needs our table for the controls. So no SQL package is added.

## Constraints

- Playwright runs in a Node child process (it hangs under Bun).
- `effect` 4.2.1. New packages at the same version: `@effect/platform-bun` (child process).
- `@types/bun` stays at 1.3.5.
- Spike result (2026-12-22): `effect/process` with `@effect/platform-bun/BunServices` drives a Node child on Windows (lines both ways with stdin open, child gone after the scope closes). The package stays.
- The API keeps its paths, status codes and response shapes, so the web app, MCP server and CLI keep working.
- Existing libraries open unchanged; schema changes are additive.

## Controlling an import

| Limit | Default | Range |
|---|---|---|
| Pages visited at once | 3 (`CAPTURE_CONCURRENCY`) | 1 to 8 |
| Pages of one site at once | 1 | 1 to 8 |
| Model inference at once | 1 | fixed |

- `GET /api/queue`: paused or not, the two adjustable limits, and counts (queued, running, done, failed, unchanged, cancelled).
- `PATCH /api/queue`: pause, resume, change a limit. Takes effect without a restart. Saved, so it survives one. Lowering a limit or pausing lets running captures finish.
- `DELETE /api/jobs/:id`: cancel one. `DELETE /api/jobs`: cancel all queued.
- `bun run jobs [status|pause|resume|cancel|limit N]`: the same from the terminal.
- Cancelling a running job closes its browser page. Nothing is stored for a cancelled job, unless its capture was already saved.
- A site that is queued or running is not queued again; the request returns the existing job.

All five controls are in scope: list, cancel, pause, counts and the per-site limit.

## Behaviour on failure

| Event | Result |
|---|---|
| Restart or Ctrl+C | Unfinished jobs resume, in order. |
| Same job was running at two unclean stops | It becomes a failure, so one bad page cannot loop. A clean stop does not count. |
| Browser crashes | Runner starts a new one; affected captures retry. |
| Runner exits or stops answering | Runner is restarted; affected captures retry, within the 3-attempt limit. |
| Address cannot be loaded | Fails at once. |
| Page extraction or screenshot fails | Fails under its own type, no retry. |
| Model missing or broken | Capture is kept; the other models still work. |

On shutdown: stop accepting, stop starting jobs, interrupt running ones, close the runner, then close the database.

## Parts

- **Errors:** `Schema.TaggedError` classes, also used to decode what the runner sends. Fix the duplicated `NavigationFailed` variant.
- **Runner process:** `effect/process` with the Bun platform layer. Protocol gains a `cancel` message; messages are decoded with Schema.
- **Harvester and use case:** Effects, with interruption reaching the browser page.
- **Model work:** leaves the capture job. A single background worker fills in missing model enrichments for saved captures, so a restart loses none. A job is "done" once the capture is saved; tags and vectors arrive shortly after.
- **Queue:** behind a small interface (add, list, cancel, settings), so how a job runs can change without touching the controls.
- **Services and runtime:** harvester, queue and models are services with layers; one `ManagedRuntime` in the composition root.
- **HTTP:** `HttpApi` with Schema contracts replaces Hono and the API's zod schemas, served through `HttpRouter.toWebHandler` inside the existing `Bun.serve`. The WebSocket stays as it is.
- **`Result`:** replaced only in files touched here.
- **Small items:** pass `dtype: "fp32"`; raise `idleTimeout` so a first search can outlast model loading; load models independently so one corrupt download does not disable the rest.

## Order

Tests pass after each step, one commit each.

1. Spike: spawn the Node runner through `effect/process` on Windows. If it fails, keep `Bun.spawn` wrapped in a scope and drop the package.
2. Tagged errors and the crashed-browser fix.
3. Queue: resume, limits, pause, cancel, duplicates, shutdown.
4. Harvester and runner: deadlines, cancellation.
5. Use case, model worker, small items.
6. `HttpApi`. Last, so it can be dropped without touching the rest.

Tests use a fake harvester and `TestClock`; one manual import of real bookmarks into a scratch `DATA_DIR` at the end, including a restart and a killed browser.

## Later: several pages per site

Wanted, not part of this work. It gets its own design. What this one must not rule out:

- A job is one address. Pages of a site can later be jobs that share a parent, added as a column.
- The per-site limit already covers many jobs from one site.
- `Workflow` can be reconsidered then for running a multi-page capture as one unit.

## Left to the builder

Module layout, service names, table columns, deadline values, and whether 500 queued cards slow the canvas (measure; fix only if they do).
