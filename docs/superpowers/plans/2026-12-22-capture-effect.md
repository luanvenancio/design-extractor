# Capture Path on Effect Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A bookmarks import of hundreds of links runs unattended, survives crashes and restarts, and can be controlled while it runs.

**Architecture:** Our own job table (`capture_jobs`) is the source of truth; an Effect scheduler runs jobs from it in a `FiberMap`. The harvester, use case and a new model worker are Effects composed in one `ManagedRuntime`. The Node runner is driven through `effect/process`, and the API moves from Hono to `HttpApi` last.

**Tech Stack:** TypeScript on Bun, `effect` 4.2.1, `@effect/platform-bun` 4.2.1, `bun:sqlite`, Playwright in a Node child process.

**Spec:** `docs/superpowers/specs/2026-12-22-capture-effect-design.md`

## Global Constraints

- `effect` stays `4.2.1`; the only new package is `@effect/platform-bun@4.2.1`, added with `pnpm add`. No SQL package.
- `@types/bun` stays `1.3.5`.
- Playwright runs only in the Node child process.
- Check Effect APIs in `node_modules/effect/ai-docs` and `node_modules/effect/src` before using them, not from memory.
- API paths, status codes and response shapes stay as they are; new ones are additive. Web, `mcp/server.mjs` and the CLI keep working.
- Existing libraries open unchanged; schema changes are additive (`ADDED_COLUMNS`, `CREATE TABLE IF NOT EXISTS`).
- Search, SQL queries and `src/core/logic` stay plain TypeScript. `src/shared/result` is replaced only in files a task already changes.
- No Effect in the web bundle. No new web UI controls.
- Limits: pages at once 3 (`CAPTURE_CONCURRENCY`), range 1 to 8; per site 1, range 1 to 8; model inference 1, fixed. Attempts per capture: 3.
- After every task: `bun test src` passes and `bunx tsc --noEmit -p tsconfig.json` is clean. Web changes also: `bun run --cwd web build`.
- One commit per task on `rebuild`. No push, no pull request.

## Review Focus

1. A page that kills the runner every time: it must end as a failure, and the jobs sharing the runner must still finish (Task 6).
2. Ctrl+C on Windows reaches the Node child too: jobs must be released as queued, not stored as failures (Tasks 4 and 7).
3. Cancel arriving while the capture is being saved: the job ends `done`, never a stored capture reported as cancelled (Task 7).
4. A library created before this change, with rows left in `capture_jobs`: they resume (Task 3).
5. The same link twice in one request, or in different spellings (`www.`, `utm_`, trailing slash): one job (Task 3).

---

### Task 1: Spike — drive a Node child through `effect/process`

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`
- Create (throwaway, scratchpad only): a script and a `.mjs` child that echoes JSON lines

**Interfaces:**
- Produces: a yes/no decision, and the layer name that provides `ChildProcessSpawner` under Bun (used by Tasks 6 and 7).

- [ ] **Step 1:** `pnpm add @effect/platform-bun@4.2.1`
- [ ] **Step 2:** In the script, spawn `node child.mjs` with `ChildProcess.make` and piped stdio. Send 3 JSON lines on stdin, read 3 back on stdout, interrupt the scope, and print whether the child is still alive. Follow `ai-docs/src/60_child-process`.
- [ ] **Step 3:** Run it with `bun`. Pass: 3 lines echoed while stdin stays open, and no `node` child left after the scope closes.
- [ ] **Step 4:** If it fails, `pnpm remove @effect/platform-bun` and, in Task 6, wrap `Bun.spawn` in `Effect.acquireRelease` behind the same interface. Record the outcome in the spec's "Constraints".
- [ ] **Step 5:** Commit `package.json`, the lockfile and `docs/superpowers/`: `Add Effect Bun platform, capture design and plan`

### Task 2: Typed errors and the crashed-browser fix

**Files:**
- Create: `src/core/errors/harvest.ts`, `src/infra/external/browser-holder.ts`, `src/infra/external/browser-holder.test.ts`, `src/infra/external/classify.ts`, `src/infra/external/classify.test.ts`
- Modify: `src/core/errors/domain.ts`, `src/core/logic/reasons.ts`, `src/infra/external/{capture-protocol,capture-runner,capture-resilience,capture-resilience.test,browser-resource,playwright-harvester.adapter,subprocess-harvester}.ts`, `src/app/usecases/capture-site.usecase.ts`

**Interfaces:**
- Produces, in `harvest.ts`: `Schema.TaggedError` classes `NavigationTimeout`, `NavigationFailed`, `BrowserInitFailed`, `BrowserCrashed`, `DomExtractionFailed`, `MediaCaptureFailed`, `RunnerFailed`, each `{ url: string, detail: string }`; `HarvestError` (their union, also exported as a `Schema.Union` of the same name); `isRetryableHarvestError(e: HarvestError): boolean`.
- The stored `errorType` is the `_tag`. The old `HarvestError` union (with its duplicated variant) is removed from `domain.ts`.
- `classifyStepError(cause: unknown, step: "navigate" | "extract" | "screenshot", browserConnected: boolean, url: string): HarvestError`
- `makeBrowserHolder(launch: () => Promise<Browser>): { get: Effect.Effect<Browser, BrowserInitFailed>; close: Effect.Effect<void> }`

- [ ] **Step 1: Write the failing tests**

```ts
const tag = (cause: string, step: "navigate" | "extract" | "screenshot", up = true) =>
  classifyStepError(new Error(cause), step, up, "https://a.example")._tag;

it("names each failure truthfully", () => {
  expect(tag("net::ERR_NAME_NOT_RESOLVED", "navigate")).toBe("NavigationFailed");
  expect(tag("Timeout 20000ms exceeded", "navigate")).toBe("NavigationTimeout");
  expect(tag("boom", "extract")).toBe("DomExtractionFailed");
  expect(tag("boom", "screenshot")).toBe("MediaCaptureFailed");
  expect(tag("Target closed", "extract", false)).toBe("BrowserCrashed");
});

it("retries only transient failures", () => {
  const retried = [NavigationTimeout, BrowserCrashed, RunnerFailed];
  const final = [NavigationFailed, BrowserInitFailed, DomExtractionFailed, MediaCaptureFailed];
  for (const E of retried) expect(isRetryableHarvestError(new E({ url: "u", detail: "d" }))).toBe(true);
  for (const E of final) expect(isRetryableHarvestError(new E({ url: "u", detail: "d" }))).toBe(false);
});

it("launches a new browser after the old one disconnects", async () => {
  let launches = 0;
  let up = true;
  const holder = makeBrowserHolder(async () => {
    launches += 1;
    up = true;
    return { isConnected: () => up, close: async () => {} } as unknown as Browser;
  });
  await Effect.runPromise(holder.get);
  await Effect.runPromise(holder.get);
  expect(launches).toBe(1);
  up = false;
  await Effect.runPromise(holder.get);
  expect(launches).toBe(2);
});
```

- [ ] **Step 2:** `bun test src/infra/external` — FAIL, modules not found.
- [ ] **Step 3:** Implement the three units and switch callers from `.type`/`cause` to `_tag`/`detail`. The runner encodes errors with the `HarvestError` schema and `subprocess-harvester` decodes them. `classify` keeps the existing `PERMANENT_NAVIGATION_FAILURE` pattern. The adapter takes a browser holder instead of a `Browser`.
- [ ] **Step 4:** In `failureText` add, before the regex checks: `BrowserCrashed` → "The browser stopped while capturing this page.", `RunnerFailed` → "The capture process stopped while capturing this page.", `DomExtractionFailed` → "The page loaded but could not be read.", `MediaCaptureFailed` → "The page loaded but no screenshot could be taken."
- [ ] **Step 5:** `bun test src` and `tsc` — PASS.
- [ ] **Step 6:** Commit: `Give harvest failures true types and relaunch a crashed browser`

### Task 3: Job store

**Files:**
- Create: `src/infra/queue/job-store.ts`, `src/infra/queue/job-store.test.ts`
- Modify: `src/infra/sqlite/schema.ts`

**Interfaces:**
- Schema: `capture_jobs` gains `state TEXT NOT NULL DEFAULT 'queued'`, `attempts INTEGER NOT NULL DEFAULT 0`, `site TEXT NOT NULL DEFAULT ''`, `url_key TEXT NOT NULL DEFAULT ''` (in `SCHEMA_SQL` and `ADDED_COLUMNS`). New table `queue_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL)`.
- Produces:

```ts
type JobState = "queued" | "running" | "done" | "failed" | "unchanged" | "cancelled";
interface Job { id: string; url: string; site: string; state: JobState; attempts: number; createdAt: number }
interface Settings { paused: boolean; pages: number; perSite: number }
createJobStore(db: Database): {
  add(url: string): { job: Job; created: boolean };
  claim(perSite: number): Job | null;   // oldest queued whose site is below perSite; sets running, attempts + 1
  finish(id: string, state: "done" | "failed" | "unchanged" | "cancelled"): void;
  release(id: string): void;            // back to queued, attempts - 1
  recover(): Job[];                     // returns the jobs it marked failed
  open(): Job[];                        // running, then queued, oldest first
  cancelQueued(): Job[];
  counts(): Record<JobState, number>;
  settings(defaults: Settings): Settings;
  saveSettings(patch: Partial<Settings>): void;
}
```

- `url_key` is `normalizeUrl(url) ?? url`; `site` is its hostname. `add` returns the open job with the same key. When nothing is open, `add` first deletes finished rows, so counts describe the current import.
- `recover` handles every `running` row: `attempts >= 2` → `failed`, otherwise `queued`. Rows from an older library have empty `url_key` and `site`; fill them there.

- [ ] **Step 1: Write the failing tests** (each on `openDatabase(":memory:")`)

```ts
it("queues one job per page however the address is spelled", () => {
  const first = store.add("https://www.a.example/x/?utm_source=n");
  const again = store.add("https://a.example/x");
  expect([first.created, again.created, again.job.id === first.job.id]).toEqual([true, false, true]);
});

it("claims in order, skipping a site that is at its limit", () => {
  for (const u of ["https://a.example/1", "https://a.example/2", "https://b.example/"]) store.add(u);
  expect(store.claim(1)!.url).toBe("https://a.example/1");
  expect(store.claim(1)!.url).toBe("https://b.example/");
  expect(store.claim(1)).toBeNull();
});

it("resumes after one unclean stop and fails after two", () => {
  store.add("https://a.example");
  store.claim(1);
  expect(store.recover()).toEqual([]);
  expect(store.counts().queued).toBe(1);
  store.claim(1);
  expect(store.recover()).toHaveLength(1);
  expect(store.counts().failed).toBe(1);
});

it("does not count a clean stop", () => {
  store.add("https://a.example");
  for (let i = 0; i < 3; i++) store.release(store.claim(1)!.id);
  expect(store.open()[0]!.attempts).toBe(0);
});
```

Also: `opens a library from before the change` (create `capture_jobs(id, url, created_at)` with one row in a temp file, `openDatabase` it, `recover()`, expect one queued job with its site filled), `keeps counts until the next import starts`, and `keeps settings across reopen`.

- [ ] **Step 2:** `bun test src/infra/queue/job-store.test.ts` — FAIL.
- [ ] **Step 3:** Implement. `claim` is one transaction.
- [ ] **Step 4:** Run again — PASS.
- [ ] **Step 5:** Commit: `Add a durable capture job store`

### Task 4: Effect scheduler

**Files:**
- Rewrite: `src/infra/queue/in-process-queue.ts` and its test
- Modify: `src/infra/composition-root.ts`, `src/server.ts`, `src/infra/http/routes/api.ts`, `api.test.ts`, `web/src/lib/api.ts`

**Interfaces:**
- Consumes: `createJobStore` (Task 3).
- Produces:

```ts
interface QueueStatus extends Settings { counts: Record<JobState, number> }
interface CaptureQueue {
  enqueue(urls: readonly string[]): Effect.Effect<{ jobId: string; url: string }[]>;
  cancel(jobId: string): Effect.Effect<boolean>;      // false when no open job has that id
  cancelQueued: Effect.Effect<number>;
  status: Effect.Effect<QueueStatus>;
  configure(patch: Partial<Settings>): Effect.Effect<QueueStatus>;
  jobs: Effect.Effect<{ jobId: string; url: string; state: "queued" | "running" }[]>;
}
makeCaptureQueue(options: {
  db: Database;
  defaultPages: number;
  run: (url: string, progress: ProgressSink) => Effect.Effect<JobOutcome>;
  onEvent: (e: JobEvent) => void;
  onProgress?: (jobId: string, p: CaptureProgress) => void;
  onInterrupted: (job: Job) => void;   // stores the "Interrupted" failure
  logger: ILogger;
}): Effect.Effect<CaptureQueue, never, Scope.Scope>
```

- `JobState` in `JobEvent` gains `"cancelled"`. `takeInterruptedJobs` is removed.
- Running jobs live in a `FiberMap` keyed by job id; a sliding `Queue` of capacity 1 wakes the scheduler after enqueue, finish and configure.
- An interrupted job is `cancelled` if `cancel` asked for it, otherwise released. A defect in `run` marks the job `failed` and the scheduler goes on.

- [ ] **Step 1: Write the failing tests** with a `run` whose jobs wait on `Deferred`s:
  - `runs at most the page limit`: 3 sites, limit 2 → 2 running.
  - `runs one page of a site at a time`.
  - `pause stops new starts and lets running jobs finish`; resume starts the rest.
  - `raising the limit starts more at once`.
  - `cancel interrupts a running job`: its `run` records interruption; event and count are `cancelled`; the next job starts.
  - `cancelQueued leaves running jobs alone`.
  - `closing the scope releases running jobs`: afterwards the row is `queued` with `attempts` 0 and `run` was not started again.
  - `a crashed job does not stall the queue` (carried over from the old test).
- [ ] **Step 2:** `bun test src/infra/queue` — FAIL.
- [ ] **Step 3:** Implement. In the composition root, wrap today's `captureSite` with `Effect.promise` (real interruption arrives in Task 7), build the queue in a `ManagedRuntime`, and make `shutdown` dispose the runtime before closing the database. Route handlers call `Effect.runPromise`. In `web/src/lib/api.ts`, a `cancelled` job event removes the job and refreshes.
- [ ] **Step 4:** `bun test src`, `tsc`, `bun run --cwd web build` — PASS.
- [ ] **Step 5:** Commit: `Run captures from a resumable Effect queue`

### Task 5: Controls in the API and the terminal

**Files:**
- Modify: `src/infra/http/routes/api.ts`, `api.test.ts`, `src/cli/import-bookmarks.ts`, `package.json`
- Create: `src/cli/jobs.ts`

**Interfaces:**
- Consumes: `CaptureQueue` (Task 4).
- Produces: `GET /api/queue` → `QueueStatus`. `PATCH /api/queue` body `{ paused?: boolean, pages?: 1..8, perSite?: 1..8 }` → `QueueStatus`, 400 `{ error }` otherwise. `DELETE /api/jobs/:id` → 204, or 404 `{ error: "Job not found" }`. `DELETE /api/jobs` → `{ cancelled: number }`.
- `bun run jobs [status|pause|resume|cancel [id]|limit <pages>|site-limit <n>]`, honouring `LIBRARY_URL`; no argument means `status`; `cancel` with no id cancels all queued.

- [ ] **Step 1:** Add API tests: `pauses, resumes and reports counts`; `refuses a limit of 0 or 9` (400); `cancels one job, then 404 for it`; `cancels all queued`.
- [ ] **Step 2:** `bun test src/infra/http` — FAIL with 404s.
- [ ] **Step 3:** Implement the routes and the CLI. The import's last line also says "Follow it with: bun run jobs".
- [ ] **Step 4:** `bun test src` and `tsc` — PASS. Start the server on a scratch `DATA_DIR`, run `bun run jobs pause` and `bun run jobs`; expect `paused` and zero counts.
- [ ] **Step 5:** Commit: `Add pause, resume, limits and cancel for captures`

### Task 6: Harvester on `effect/process`

**Files:**
- Rewrite: `src/infra/external/subprocess-harvester.ts`
- Create: `src/infra/external/subprocess-harvester.test.ts`, `src/infra/external/fixtures/fake-runner.mjs`
- Modify: `capture-protocol.ts`, `capture-runner.ts`, `playwright-harvester.adapter.ts`, `src/core/domain/ports.ts`, `composition-root.ts`

**Interfaces:**
- Consumes: errors (Task 2), the spawner layer (Task 1).
- Produces:

```ts
// ports.ts replaces IHarvester
interface IHarvester {
  capture(url: string, onProgress?: ProgressSink): Effect.Effect<Captured, HarvestError>;
}
makeSubprocessHarvester(options: {
  workDir: string; logger: ILogger;
  command?: readonly [string, ...string[]];   // tests; default builds and runs capture-runner
  deadlineMs?: number;                        // default 210_000 per try
}): Effect.Effect<IHarvester, never, Scope.Scope | ChildProcessSpawner.ChildProcessSpawner>
```

- Protocol, as Schema: requests `{ type: "capture", id, url }` and `{ type: "cancel", id }`; messages are progress or result, as now.
- Interrupting `capture` sends `cancel`; the runner interrupts that capture's fiber, which closes its browser context, and sends no result.
- Runner exit or deadline: the process is killed, every waiting capture fails with `RunnerFailed`, and the next try starts a new runner. `RunnerFailed` is tried 3 times in all.
- Closing the scope ends stdin, waits 5 s, then kills.

- [ ] **Step 1:** Write `fake-runner.mjs`, which picks its behaviour from the URL: `ok` returns a minimal success; `crash` exits with code 1; `crash-once` exits the first time, using a marker file in `CAPTURE_WORK_DIR`; `hang` never answers; `wait` answers only after writing a `cancelled-<id>` marker when told to cancel.
- [ ] **Step 2: Write the failing tests**
  - `returns a capture` (`ok`).
  - `starts a new runner after a crash and retries` (`crash-once` succeeds).
  - `gives up after 3 tries` (`crash` → `RunnerFailed`).
  - `neighbours of a crashing page still finish`: `ok` and `crash` together; `ok` succeeds.
  - `kills a silent runner` (`hang`, `deadlineMs: 200` → `RunnerFailed`).
  - `tells the runner when a capture is cancelled`: fork `wait`, interrupt, expect the marker file.
- [ ] **Step 3:** `bun test src/infra/external/subprocess-harvester.test.ts` — FAIL.
- [ ] **Step 4:** Implement. The adapter's `capture` returns the Effect directly (no `runPromise`, no `shared/result`); the runner runs it with `Effect.runFork` and keeps the fibers by id.
- [ ] **Step 5:** `bun test src` and `tsc` — PASS. Capture one real page through the running server to check the runner bundle.
- [ ] **Step 6:** Commit: `Drive the capture runner through Effect with deadlines and cancel`

### Task 7: Use case, runtime and shutdown

**Files:**
- Modify: `src/app/usecases/capture-site.usecase.ts`, `src/infra/sqlite/capture-repository.ts`, `composition-root.ts`, `src/server.ts`, `api.test.ts`
- Create: `src/app/usecases/capture-site.test.ts`

**Interfaces:**
- Consumes: `IHarvester` (Task 6), `CaptureQueue` (Task 4).
- Produces: `makeCaptureSite(deps): (url: string, onProgress?: ProgressSink) => Effect.Effect<JobOutcome>`; `CaptureRepository.save` returns `Effect.Effect<Capture, DatabaseError>`.
- Everything from `captures.save` through `indexCapture` is uninterruptible, and the queue records the returned outcome, so a saved capture is never reported as cancelled. The working screenshot is removed by a finalizer, interrupted or not.
- `shutdown` order: stop the HTTP server, dispose the runtime (scheduler stops, running jobs released, runner closed), close the database. A second Ctrl+C exits at once.

- [ ] **Step 1: Write the failing tests** with a fake harvester: `saves a capture`; `stores a failure with the error's tag`; `interrupting during the visit stores nothing and removes the working file`; `interrupting during the save still returns the capture`; and, with a queue and a fake runner that dies with `RunnerFailed` as the scope closes, `shutdown leaves the job queued and stores no failure`.
- [ ] **Step 2:** `bun test src/app` — FAIL.
- [ ] **Step 3:** Implement. Remove the `Effect.promise` wrapper from Task 4. The runner child must not turn SIGINT into failures: it ignores SIGINT and leaves when stdin closes.
- [ ] **Step 4:** `bun test src` and `tsc` — PASS. On Windows: start an import of 5 links into a scratch `DATA_DIR`, press Ctrl+C mid-capture, restart. Expected: the jobs resume and no failure is listed.
- [ ] **Step 5:** Commit: `Compose the capture path in one Effect runtime with clean shutdown`

### Task 8: Model worker

**Files:**
- Create: `src/infra/queue/model-worker.ts`, `model-worker.test.ts`
- Modify: `capture-site.usecase.ts`, `composition-root.ts`

**Interfaces:**
- Consumes: `produceFor`, `indexCapture`, `EnrichmentProducer`.
- Produces: `makeModelWorker(options: { db; producers: () => Promise<readonly EnrichmentProducer<unknown>[]>; permit: Semaphore.Semaphore; logger }): Effect.Effect<{ wake: Effect.Effect<void> }, never, Scope.Scope>`
- The use case drops `modelProducers` and calls `wake` after saving. `embedVisual` takes the same one-permit semaphore.
- The worker runs at start and on wake, one capture at a time, newest first, over captures lacking a row for any of its producers. A `(capture, producer)` that fails is not retried until restart.

- [ ] **Step 1: Write the failing tests** with fake producers: `fills in what saved captures lack` (two seeded captures, no wake); `picks up a capture after wake`; `skips a failure and goes on`, with the failing producer called once per capture; `runs one computation at a time`; `does nothing when no models load`.
- [ ] **Step 2:** `bun test src/infra/queue/model-worker.test.ts` — FAIL.
- [ ] **Step 3:** Implement; "lacking" is matched on kind, producer and producer version.
- [ ] **Step 4:** `bun test src` and `tsc` — PASS.
- [ ] **Step 5:** Commit: `Fill in model results outside the capture job`

### Task 9: Model loading and the first search

**Files:**
- Modify: `src/infra/external/ai-transformers.adapter.ts`, `src/server.ts`, `composition-root.ts`
- Create: `src/infra/external/ai-transformers.test.ts`

**Interfaces:**
- Produces: `TransformersAIAdapter.init(load?: typeof pipeline)`; it fails only when every model fails. A method whose model is missing returns `err({ type: "ServiceDegraded", component: "AI", message })`.

- [ ] **Step 1: Write the failing tests** with a fake `load`: `a broken classifier leaves text embeddings working`; `fails when nothing loads`; `loads with dtype fp32`.
- [ ] **Step 2:** `bun test src/infra/external/ai-transformers.test.ts` — FAIL.
- [ ] **Step 3:** Load the two pipelines with `Promise.allSettled`; pass `{ dtype: "fp32" }` to them and to the two SigLIP `from_pretrained` model calls. Set `idleTimeout: 120` on `Bun.serve`.
- [ ] **Step 4:** `bun test src` and `tsc` — PASS. Start the server and search once: no "dtype not specified" notice, and the request answers.
- [ ] **Step 5:** Commit: `Load models independently and let the first search finish`

### Task 10: `HttpApi`

**Files:**
- Create: `src/infra/http/contract.ts`, `src/infra/http/handlers.ts`
- Delete: `src/infra/http/routes/api.ts`
- Modify: both API test files, `src/server.ts`, `package.json` (remove `hono`)

**Interfaces:**
- Consumes: the queue and library services.
- Produces: `Api` (an `HttpApi` with every current endpoint under `/api`, contracts as Schema, no server imports in `contract.ts`); `createApiHandler(library: Library): { handler: (req: Request) => Promise<Response>; dispose: () => Promise<void> }`, built with `HttpRouter.toWebHandler` and `HttpServer.layerServices`.
- Errors keep their bodies (`{ error }`, plus `rejected`, `capped`, `details` where sent today). Schema decode failures are mapped with `HttpApiMiddleware.layerSchemaErrorTransform`.
- `server.ts` serves `public/` with `Bun.file`; paths containing `..` get 404.

- [ ] **Step 1:** Change only the tests' request helper, to `handler(new Request("http://x/api" + path, init))`. Keep every assertion. Add `keeps the error bodies`: for a bad note, a bad limit, a search with no terms and a missing capture, assert the status and the exact `error` text sent today.
- [ ] **Step 2:** `bun test src/infra/http` — FAIL.
- [ ] **Step 3:** Implement, following `ai-docs/src/51_http-server`. Delete the zod schemas from the API; `zod` stays for `config/env.ts`.
- [ ] **Step 4:** `bun test src`, `tsc`, web build — PASS. `node web/bench/verify.mjs` against a running server, and one `mcp/server.mjs` listing call.
- [ ] **Step 5:** Commit: `Serve the API with Effect HttpApi`

### Task 11: Verify with a real import

**Files:**
- Modify: `docs/architecture.md`, `README.md` (the `bun run jobs` line)

- [ ] **Step 1:** Import one folder of at least 30 real bookmarks into a scratch `DATA_DIR`. During it: pause and resume, cancel one, end the browser process, then restart the server with Ctrl+C. Expected: every link ends as a capture, a failure with a true type, or cancelled; `bun run jobs` counts add up; no `node` or browser process is left after stopping.
- [ ] **Step 2:** With 500 queued links and the queue paused, open the canvas and record whether it stays responsive. Fix only if it does not.
- [ ] **Step 3:** Update the two documents.
- [ ] **Step 4:** Commit: `Document capture controls`
