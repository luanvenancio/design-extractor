# Database, Search and Models on Effect Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Database code, search and models return Effects with typed errors, with no change in behaviour.

**Architecture:** `query()` wraps the existing `bun:sqlite` SQL. Models and Search become services with layers; the model permit lives inside Models.

**Tech Stack:** Bun, TypeScript, `effect` 4.2.1, `bun:sqlite`.

**Spec:** `docs/superpowers/specs/2026-12-22-effect-data-search-models-design.md`

## Global Constraints

- No change to behaviour, API paths, status codes, response shapes, SQL results, schema or ranking.
- No new package, no ORM. `@types/bun` stays at 1.3.5.
- `src/core/logic` and other pure code stay plain functions.
- Never touch `data/`. Tests use `:memory:` or a temp folder. No push, no pull request.
- Check the exact Effect API in `node_modules/effect/src` before using it; 4.x differs from 3.x.
- After every task: `bun test` passes and `bunx tsc --noEmit` is no worse than the baseline; one commit.

## Review Focus

- Search during a backfill: gets the permit ahead of the worker's next inference (Task 2).
- Models fail to load: words-only results, and the next use tries again (Task 2).
- Database refuses: the request answers 500 and the queue keeps scheduling (Tasks 3, 4).
- Capture cancelled during its save: stored, indexed, worker woken (Task 1).
- Capture deleted during a backfill: no enrichment or index row for it (Task 1).

---

### Task 0: Baseline

- [ ] `bun install` in the worktree, then record the results of `bun test` and `bunx tsc --noEmit`. Stop and report if tests already fail.

### Task 1: The two model-worker leftovers

**Files:** Modify `src/infra/queue/model-worker.ts`, `src/app/usecases/capture-site.usecase.ts`; test `model-worker.test.ts`, `capture-site.test.ts`.

**Interfaces:** `makeModelWorker` and `makeCaptureSite` signatures unchanged.

- [ ] Failing test in `capture-site.test.ts`: interrupt while `captures.save` is held open (as the existing interrupt-during-save test does); assert `wakeModels` ran once and the outcome is `capture`.
- [ ] Move `yield* deps.wakeModels` inside `keep`, within `Effect.uninterruptible`. Test passes.
- [ ] Tests in `model-worker.test.ts`: "a capture deleted while another is being filled gets nothing" (`calls` has no entry for it, no enrichment row) and "a capture saved during a pass goes next" (ids `old1`, `old2`; insert `new` with a higher `captured_at` and wake during the first compute; `new` is computed before `old1`).
- [ ] Replace `nextLacking` with one SQL query returning every capture lacking any producer, newest first (`NOT EXISTS` per producer). Walk that list; skip `failed` keys and captures no longer present; when the wake queue holds a signal, take it and query again.
- [ ] Run `bun test`; commit `Wake the model worker on a cancelled save, and query what is lacking once`.

### Task 2: Models service

**Files:**
- Create: `src/infra/external/models.ts`, `models.test.ts`
- Modify: `core/errors/domain.ts`, `core/domain/ports.ts`, `infra/external/ai-transformers.adapter.ts` (+ test), `infra/search/{producers,reprocess,ollama-labels}.ts` (+ tests), `infra/queue/model-worker.ts`, `app/usecases/capture-site.usecase.ts`, `infra/composition-root.ts`, `cli/reprocess.ts`
- Delete: `src/shared/result.ts`

**Interfaces, produces:**

```ts
// core/errors/domain.ts, all Schema.TaggedError
ModelLoadFailed{cause}  ModelUnavailable{model}  InferenceFailed{task,input,cause}
StorageError{operation,cause}  EnrichmentFailed{kind,cause}  DatabaseError{operation,cause}
type AiError = ModelLoadFailed | ModelUnavailable | InferenceFailed

// core/domain/ports.ts (IAIService, INotifier, ISiteRepository, IQueuePublisher, NotifyPayload go)
interface IModels {
  ready: Effect<boolean>                       // loads if needed; false logs the existing warning
  embedText(text): Effect<number[], AiError>
  embedForImages(text): Effect<number[], AiError>
  embedImage(path): Effect<number[], AiError>
  classifyImage(path, threshold?): Effect<string[], AiError>
}

// infra/external/models.ts
class Models extends Context.Service<Models, IModels>()("design-extractor/Models")
makeModels(options: { logger: ILogger; load?: () => Promise<ModelBackend> }): Effect<IModels>
type ModelBackend = Pick<TransformersAIAdapter, "generateEmbedding"|"embedTextForImages"|"embedImage"|"classifyImage">

// adapter: static init(load?): Promise<TransformersAIAdapter>; methods return Promise<value> and throw the errors above
// producers: compute(capture): Effect<T, AiError | StorageError | EnrichmentFailed>
// produceFor(db, capture, producer): Effect<boolean, AiError | StorageError | EnrichmentFailed | DatabaseError>
```

`ModelWorkerOptions.permit` is removed; `producers` becomes `Effect<readonly EnrichmentProducer<unknown>[]>`.

- [ ] Failing tests in `models.test.ts` with a fake backend: (a) two concurrent calls never overlap; (b) with a long queue of worker-style calls, a later `embedText` runs right after the call in progress and the one already waiting; (c) `load` rejecting once gives `ready === false`, then `true`; (d) a backend throw arrives as `InferenceFailed`.
- [ ] Implement `makeModels`: cached load promise reset on failure, one `Semaphore` around each inference, not around `load`.
- [ ] Move producers, `produceFor`, `reprocessEnrichments` (a failed producer still ends the run) and the adapter to the signatures above. Move the permit test from `model-worker.test.ts` into (a).
- [ ] Composition root builds `Models` and hands search and the capture job `Effect<number[] | null>` through `Effect.orElseSucceed(() => null)` (search keeps Promise callbacks with `Effect.runPromise` until Task 3).
- [ ] `cli/reprocess.ts`: on load failure print `[FATAL] AI init failed:` and exit 1. Delete `result.ts`; `grep -r "shared/result" src` is empty.
- [ ] Run `bun test`; commit `Run the models as one Effect service that holds the permit`.

### Task 3: Repositories, queries and search

**Files:**
- Create: `src/infra/sqlite/query.ts`, `query.test.ts`
- Modify: `infra/sqlite/{capture-repository,library-queries,failure-repository,version-facts,blob-store,db}.ts`, `infra/image/card-cache.ts`, `infra/search/{reprocess,hybrid-search,palette-match,collapse-by-address}.ts`, `app/usecases/{search-library,capture-site}.usecase.ts`, `infra/http/handlers.ts`, `cli/{reprocess,prune-versions}.ts`, `infra/composition-root.ts`, their tests

**Interfaces, produces:**

```ts
query<A>(operation: string, run: () => A): Effect<A, DatabaseError>
```

Every exported function that reads or writes `db` keeps its name and parameters and returns `Effect<same value, DatabaseError>`: `FailureRepository.*`, `listCaptures`, `getHistory`, `noteFor`, `setNote`, `deleteCapture`, `getCaptureDetail`, `getScreenshotAsset`, `filterCaptureIds`, `captureStatuses`, `versionCount`, `newestVersion`, `prunableVersions`, `indexCapture`, `rebuildSearchIndex`, `facetCandidates`, `similarCaptures`, `similarAddresses`, `hybridSearch`, `matchPalette`, `collapseByAddress`. `BlobStore.put/get/has`, `cachedCardPicture`, `warmCardPictures` return `Effect<…, StorageError>`. `openDatabase` stays synchronous. `makeSearchLibrary(deps)` returns `(input) => Effect<SearchOutcome, DatabaseError>`; `deps.embed` and `deps.embedVisual` return `Effect<readonly number[] | null>`.

One `query` per exported function, around its whole body; no `yield*` inside a transaction. `interpretQuery` stays pure: the use case looks up the site words before calling it.

- [ ] Failing test `query.test.ts`: a throwing `run` fails with `_tag "DatabaseError"` and the given `operation`. Implement.
- [ ] Failing test in `routes/api.test.ts`: with `search_fts` dropped, `GET /api/search?q=x` answers 500.
- [ ] Convert the SQLite modules, then search, then callers. Handlers use `yield*` and `Effect.orDie` for database and storage errors. Existing assertions unchanged.
- [ ] `grep -rn "Effect.promise" src` shows only calls to libraries that cannot fail with an expected error.
- [ ] Run `bun test`; commit `Return Effects from repositories, queries and search`.

### Task 4: Job store and queue

**Files:** Modify `infra/queue/{job-store,in-process-queue}.ts` (+ tests), `infra/composition-root.ts`.

**Interfaces:** `createJobStore(db)` methods return `Effect<same value, DatabaseError>`. `CaptureQueueOptions.onInterrupted: (job: Job) => Effect<void, DatabaseError>`. `CaptureQueue` is unchanged: database errors are defects inside it, as thrown errors are today.

- [ ] Failing test: with `capture_jobs` made to refuse once during scheduling, the next enqueued job still runs.
- [ ] Convert. Keep `claim` and `FiberMap.run` adjacent, and the `cancelling` set logic as it is.
- [ ] Run `bun test` three times (ordering); commit `Return Effects from the job store`.

### Task 5: Layers in the composition root

**Files:** Modify `infra/composition-root.ts`, `infra/http/handlers.ts`, `app/usecases/search-library.usecase.ts`, `server.ts` if the `Library` shape needs it.

**Interfaces, produces:**

```ts
class Database extends Context.Service<Database, bun:sqlite Database>()("design-extractor/Database")   // Layer.effect with acquireRelease
class Search extends Context.Service<Search, {
  search(input): Effect<SearchOutcome, DatabaseError>
  similar(id: string, limit: number): Effect<SimilarHit[] | null, DatabaseError>   // null: no such capture
}>()("design-extractor/Search")
```

`Library.search` is the `Search` service; `createLibrary` stays synchronous.

- [ ] Test in `search-library.test.ts`: `similar("missing", 24)` gives `null`. Implement the service and move the `similar` handler's lookup into it.
- [ ] Compose `Database`, `Models`, `Search`, `Harvester`, `CaptureQueueService` layers in one `ManagedRuntime`; remove the manual `db.close()` and check the queue is released before the database.
- [ ] Run `bun test`; commit `Wire the database, models and search as layers`.

### Task 6: Docs and a real run

- [ ] Update `docs/architecture.md` (Models and Search services, one permit).
- [ ] Start the server on a temp `DATA_DIR`, capture three public sites, search by words and by look while model results are filling in, use "More like this", then stop it and confirm a clean exit. Report anything not run.
- [ ] Commit `Document the Effect services`.
