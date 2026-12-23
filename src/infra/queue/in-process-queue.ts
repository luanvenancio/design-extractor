import type { Database } from "bun:sqlite";
import { Cause, Context, Effect, Exit, FiberMap, Metric, Queue, Scope } from "effect";
import type { CaptureProgress, ProgressSink } from "@core/domain/progress";
import type { DatabaseError } from "@core/errors/domain";
import { siteKey } from "@core/logic/site";
import { captureJobDuration, captureJobs, queueQueued, queueRunning } from "@core/observability/metrics";
import { createJobStore, type Job, type JobState, type Settings } from "./job-store";

export type { Job, JobState, Settings } from "./job-store";

/** What a client hears about a capture job over the socket. */
export interface JobEvent {
  readonly jobId: string;
  readonly url: string;
  readonly site: string;
  readonly state: JobState;
  /** Set when the job finished: the capture or failure it produced. */
  readonly captureId?: string;
  readonly failureId?: string;
  /** With state "unchanged": the newest stored capture of the address (in `captureId`) and when it was taken. */
  readonly capturedAt?: number;
}

export type JobOutcome =
  | { readonly kind: "capture"; readonly id: string }
  | { readonly kind: "failure"; readonly id: string }
  /** Nothing was stored: the page is not considerably different from capture `id`, the newest of its address. */
  | { readonly kind: "unchanged"; readonly id: string; readonly capturedAt: number };

export interface QueueStatus extends Settings {
  readonly counts: Record<JobState, number>;
  /** When the current import was asked for, or null. */
  readonly since: number | null;
}

export interface CaptureQueue {
  /** One job per address: a link that is already queued or running returns that job. With `setId`, the saved page joins that set. */
  readonly enqueue: (urls: readonly string[], setId?: string) => Effect.Effect<{ jobId: string; url: string }[]>;
  /** False when no open job has that id. */
  readonly cancel: (jobId: string) => Effect.Effect<boolean>;
  readonly cancelQueued: Effect.Effect<number>;
  readonly status: Effect.Effect<QueueStatus>;
  readonly configure: (patch: Partial<Settings>) => Effect.Effect<QueueStatus>;
  /** Jobs not finished yet, so a page opened mid-capture can show them. */
  readonly jobs: Effect.Effect<{ jobId: string; url: string; site: string; state: "queued" | "running" }[]>;
}

export class CaptureQueueService extends Context.Service<CaptureQueueService, CaptureQueue>()("design-extractor/CaptureQueue") {}

export interface CaptureQueueOptions {
  readonly db: Database;
  /** Pages visited at once, until the user sets another number. */
  readonly defaultPages: number;
  /** `settled` is for a run that stores something and cannot then be taken back by an interrupt. */
  readonly run: (url: string, progress: ProgressSink, settled: (outcome: JobOutcome) => void) => Effect.Effect<JobOutcome>;
  readonly onEvent: (event: JobEvent) => void;
  /** Steps and live frames of a running job. */
  readonly onProgress?: (jobId: string, progress: CaptureProgress) => void;
  /** A job given up on at startup, because it was running at two unclean stops. */
  readonly onInterrupted: (job: Job) => Effect.Effect<void, DatabaseError>;
}

/**
 * Captures run in this process, a few at a time, from the `capture_jobs` table. Closing
 * the scope stops the scheduler and puts the running jobs back in the queue.
 */
export const makeCaptureQueue = (options: CaptureQueueOptions): Effect.Effect<CaptureQueue, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { db, run, onEvent, onProgress } = options;
    const store = createJobStore(db);
    const settings = () => store.settings({ paused: false, pages: options.defaultPages, perSite: 1 });
    const emit = (job: Job, event: Omit<JobEvent, "jobId" | "url" | "site">) =>
      onEvent({ jobId: job.id, url: job.url, site: siteKey(job.url), ...event });

    // inside the queue a database error is a defect: the scheduler logs it and carries on
    for (const job of yield* Effect.orDie(store.recover())) yield* Effect.orDie(options.onInterrupted(job));

    // added first, so it runs last: a job whose fiber was closed before it could start is released too
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        for (const job of yield* store.open()) if (job.state === "running") yield* store.release(job.id);
      }).pipe(Effect.orDie),
    );
    const running = yield* FiberMap.make<string>();
    const wake = yield* Queue.sliding<void>(1);
    const poke = () => void Queue.offerUnsafe(wake, undefined);
    const cancelling = new Set<string>();

    const record = (job: Job, outcome: JobOutcome) =>
      Effect.gen(function* () {
        const state = outcome.kind === "capture" ? "done" : outcome.kind === "unchanged" ? "unchanged" : "failed";
        yield* store.finish(job.id, state, outcome.kind === "failure" ? undefined : outcome.id);
        emit(job, {
          state,
          ...(outcome.kind === "failure" ? { failureId: outcome.id } : { captureId: outcome.id }),
          ...(outcome.kind === "unchanged" ? { capturedAt: outcome.capturedAt } : {}),
        });
      });
    const cancelled = (job: Job) => Effect.map(store.finish(job.id, "cancelled"), () => emit(job, { state: "cancelled" }));

    const runJob = (job: Job) => {
      let stored: JobOutcome | undefined;
      const startedAt = Date.now();
      const counted = (outcome: string) =>
        Metric.update(Metric.withAttributes(captureJobs, { outcome }), 1).pipe(
          Effect.andThen(Metric.update(captureJobDuration, Date.now() - startedAt)),
        );
      return Effect.suspend(() => run(job.url, (progress) => onProgress?.(job.id, progress), (outcome) => void (stored = outcome))).pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* () {
            const outcome = Exit.isSuccess(exit) ? exit.value : stored;
            if (outcome) {
              cancelling.delete(job.id);
              yield* record(job, outcome);
              return yield* counted(outcome.kind);
            }
            if (Exit.isSuccess(exit)) return;
            if (Cause.hasInterrupts(exit.cause)) {
              if (cancelling.delete(job.id)) {
                yield* cancelled(job);
                return yield* counted("cancelled");
              }
              yield* store.release(job.id);
              return yield* counted("requeued");
            }
            // run() reports its own failures as outcomes; reaching here is a bug worth seeing
            yield* Effect.logError("Capture job crashed", exit.cause);
            yield* store.finish(job.id, "failed");
            emit(job, { state: "failed" });
            yield* counted("crashed");
          }).pipe(Effect.orDie),
        ),
        // the job itself is over either way; what is left is a failure to record it
        Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError("Recording a capture job failed", cause))),
        Effect.withSpan("capture.job", { attributes: { "job.id": job.id, url: job.url } }),
        Effect.annotateLogs({ jobId: job.id, url: job.url }),
      );
    };

    const fill = Effect.gen(function* () {
      for (;;) {
        const { paused, pages, perSite } = yield* settings();
        if (paused || (yield* FiberMap.size(running)) >= pages) return;
        const job = yield* store.claim(perSite);
        if (!job) return;
        emit(job, { state: "running" });
        const fiber = yield* FiberMap.run(running, job.id, runJob(job));
        fiber.addObserver(poke);
      }
    });

    // a database that refuses once (locked, full disk) must not end the scheduling for good
    const schedule = fill.pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause) ? Effect.failCause(cause) : Effect.logError("Scheduling captures failed", cause),
      ),
    );
    const measure = store.counts().pipe(
      Effect.flatMap(({ running: active, queued }) => Metric.update(queueRunning, active).pipe(Effect.andThen(Metric.update(queueQueued, queued)))),
      Effect.catchCause((cause) => Effect.logWarning("Measuring the queue failed", cause)),
    );

    yield* Effect.forkScoped(Effect.forever(Queue.take(wake).pipe(Effect.andThen(schedule), Effect.andThen(measure))));
    poke();

    const status = Effect.gen(function* (): Effect.fn.Return<QueueStatus, DatabaseError> {
      return { ...(yield* settings()), counts: yield* store.counts(), since: yield* store.since() };
    }).pipe(Effect.orDie);

    return {
      enqueue: (urls, setId) =>
        Effect.gen(function* () {
          const jobs: { jobId: string; url: string }[] = [];
          for (const url of urls) {
            const { job, created } = yield* store.add(url, setId);
            if (created) emit(job, { state: "queued" });
            jobs.push({ jobId: job.id, url: job.url });
          }
          poke();
          return jobs;
        }).pipe(Effect.orDie),
      cancel: (jobId) =>
        Effect.gen(function* () {
          const job = (yield* store.open()).find((j) => j.id === jobId);
          if (!job) return false;
          if (job.state === "running") {
            cancelling.add(jobId);
            yield* FiberMap.remove(running, jobId);
            // still marked: the fiber was stopped before it started, so nothing recorded it
            if (!cancelling.delete(jobId)) return true;
          }
          yield* cancelled(job);
          poke();
          return true;
        }).pipe(Effect.orDie),
      cancelQueued: Effect.gen(function* () {
        const jobs = yield* store.cancelQueued();
        for (const job of jobs) emit(job, { state: "cancelled" });
        return jobs.length;
      }).pipe(Effect.orDie),
      status,
      configure: (patch) =>
        Effect.gen(function* () {
          yield* Effect.orDie(store.saveSettings(patch));
          poke();
          return yield* status;
        }),
      jobs: store.open().pipe(
        Effect.map((all) => all.map((j) => ({ jobId: j.id, url: j.url, site: siteKey(j.url), state: j.state as "queued" | "running" }))),
        Effect.orDie,
      ),
    };
  });
