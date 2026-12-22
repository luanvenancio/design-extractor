import type { Database } from "bun:sqlite";
import { Cause, Context, Effect, Exit, FiberMap, Metric, Queue, Scope } from "effect";
import type { CaptureProgress, ProgressSink } from "@core/domain/progress";
import { captureJobDuration, captureJobs, queueQueued, queueRunning } from "@core/observability/metrics";
import { createJobStore, type Job, type JobState, type Settings } from "./job-store";

export type { Job, JobState, Settings } from "./job-store";

/** What a client hears about a capture job over the socket. */
export interface JobEvent {
  readonly jobId: string;
  readonly url: string;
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
}

export interface CaptureQueue {
  /** One job per address: a link that is already queued or running returns that job. */
  readonly enqueue: (urls: readonly string[]) => Effect.Effect<{ jobId: string; url: string }[]>;
  /** False when no open job has that id. */
  readonly cancel: (jobId: string) => Effect.Effect<boolean>;
  readonly cancelQueued: Effect.Effect<number>;
  readonly status: Effect.Effect<QueueStatus>;
  readonly configure: (patch: Partial<Settings>) => Effect.Effect<QueueStatus>;
  /** Jobs not finished yet, so a page opened mid-capture can show them. */
  readonly jobs: Effect.Effect<{ jobId: string; url: string; state: "queued" | "running" }[]>;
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
  readonly onInterrupted: (job: Job) => void;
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
    const emit = (job: Job, event: Omit<JobEvent, "jobId" | "url">) => onEvent({ jobId: job.id, url: job.url, ...event });

    for (const job of store.recover()) options.onInterrupted(job);

    // added first, so it runs last: a job whose fiber was closed before it could start is released too
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const job of store.open()) if (job.state === "running") store.release(job.id);
      }),
    );
    const running = yield* FiberMap.make<string>();
    const wake = yield* Queue.sliding<void>(1);
    const poke = () => void Queue.offerUnsafe(wake, undefined);
    const cancelling = new Set<string>();

    const record = (job: Job, outcome: JobOutcome) => {
      const state = outcome.kind === "capture" ? "done" : outcome.kind === "unchanged" ? "unchanged" : "failed";
      store.finish(job.id, state);
      emit(job, {
        state,
        ...(outcome.kind === "failure" ? { failureId: outcome.id } : { captureId: outcome.id }),
        ...(outcome.kind === "unchanged" ? { capturedAt: outcome.capturedAt } : {}),
      });
      return outcome.kind;
    };
    const cancelled = (job: Job) => {
      store.finish(job.id, "cancelled");
      emit(job, { state: "cancelled" });
    };

    const runJob = (job: Job) => {
      let stored: JobOutcome | undefined;
      const startedAt = Date.now();
      const counted = (outcome: string) =>
        Metric.update(Metric.withAttributes(captureJobs, { outcome }), 1).pipe(
          Effect.andThen(Metric.update(captureJobDuration, Date.now() - startedAt)),
        );
      return Effect.suspend(() => run(job.url, (progress) => onProgress?.(job.id, progress), (outcome) => void (stored = outcome))).pipe(
        Effect.onExit((exit) =>
          Effect.suspend(() => {
            const outcome = Exit.isSuccess(exit) ? exit.value : stored;
            if (outcome) {
              cancelling.delete(job.id);
              return counted(record(job, outcome));
            }
            if (Exit.isSuccess(exit)) return Effect.void;
            if (Cause.hasInterrupts(exit.cause)) {
              if (!cancelling.delete(job.id)) {
                store.release(job.id);
                return counted("requeued");
              }
              cancelled(job);
              return counted("cancelled");
            }
            // run() reports its own failures as outcomes; reaching here is a bug worth seeing
            store.finish(job.id, "failed");
            emit(job, { state: "failed" });
            return Effect.logError("Capture job crashed", exit.cause).pipe(Effect.andThen(counted("crashed")));
          }),
        ),
        // the job itself is over either way; what is left is a failure to record it
        Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError("Recording a capture job failed", cause))),
        Effect.withSpan("capture.job", { attributes: { "job.id": job.id, url: job.url } }),
        Effect.annotateLogs({ jobId: job.id, url: job.url }),
      );
    };

    const fill = Effect.gen(function* () {
      for (;;) {
        const { paused, pages, perSite } = settings();
        if (paused || (yield* FiberMap.size(running)) >= pages) return;
        const job = store.claim(perSite);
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
    const measure = Effect.suspend(() => {
      const { running: active, queued } = store.counts();
      return Metric.update(queueRunning, active).pipe(Effect.andThen(Metric.update(queueQueued, queued)));
    }).pipe(Effect.catchCause((cause) => Effect.logWarning("Measuring the queue failed", cause)));

    yield* Effect.forkScoped(Effect.forever(Queue.take(wake).pipe(Effect.andThen(schedule), Effect.andThen(measure))));
    poke();

    const status = Effect.sync((): QueueStatus => ({ ...settings(), counts: store.counts() }));

    return {
      enqueue: (urls) =>
        Effect.sync(() => {
          const jobs = urls.map((url) => {
            const { job, created } = store.add(url);
            if (created) emit(job, { state: "queued" });
            return { jobId: job.id, url: job.url };
          });
          poke();
          return jobs;
        }),
      cancel: (jobId) =>
        Effect.gen(function* () {
          const job = store.open().find((j) => j.id === jobId);
          if (!job) return false;
          if (job.state === "running") {
            cancelling.add(jobId);
            yield* FiberMap.remove(running, jobId);
            // still marked: the fiber was stopped before it started, so nothing recorded it
            if (!cancelling.delete(jobId)) return true;
          }
          cancelled(job);
          poke();
          return true;
        }),
      cancelQueued: Effect.sync(() => {
        const jobs = store.cancelQueued();
        for (const job of jobs) emit(job, { state: "cancelled" });
        return jobs.length;
      }),
      status,
      configure: (patch) =>
        Effect.suspend(() => {
          store.saveSettings(patch);
          poke();
          return status;
        }),
      jobs: Effect.sync(() => store.open().map((j) => ({ jobId: j.id, url: j.url, state: j.state as "queued" | "running" }))),
    };
  });
