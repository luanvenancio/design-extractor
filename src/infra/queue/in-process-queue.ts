import { randomUUID } from "crypto";
import type { Database } from "bun:sqlite";
import type { ILogger } from "@core/domain/ports";
import type { CaptureProgress, ProgressSink } from "@core/domain/progress";

/** "unchanged": the address was visited, but the page is not different enough from its newest version to keep a new one. */
export type JobState = "queued" | "running" | "done" | "failed" | "unchanged";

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

export interface CaptureQueue {
  readonly enqueue: (urls: readonly string[]) => { jobId: string; url: string }[];
  readonly pending: () => number;
  /** Jobs not finished yet, so a page opened mid-capture can show them. */
  readonly jobs: () => { jobId: string; url: string; state: "queued" | "running" }[];
}

/**
 * Captures run in this process, a few at a time. Accepted jobs are noted in
 * `capture_jobs` until they finish, so a job that was running when the server
 * stopped is not lost silently: the caller turns what is left at startup
 * into failures (see `takeInterruptedJobs`).
 */
export const createCaptureQueue = (options: {
  readonly db: Database;
  readonly concurrency: number;
  readonly run: (url: string, jobId: string, progress: ProgressSink) => Promise<JobOutcome>;
  /** Steps and live frames of a running job. */
  readonly onProgress?: (jobId: string, progress: CaptureProgress) => void;
  readonly onEvent: (event: JobEvent) => void;
  readonly logger: ILogger;
}): CaptureQueue => {
  const { db, concurrency, run, onEvent, onProgress, logger } = options;
  const waiting: { jobId: string; url: string }[] = [];
  let running = 0;
  const inFlight = new Set<{ jobId: string; url: string }>();

  const forget = (jobId: string) => db.run(`DELETE FROM capture_jobs WHERE id = ?`, [jobId]);

  const pump = () => {
    while (running < concurrency && waiting.length) {
      const job = waiting.shift()!;
      running += 1;
      inFlight.add(job);
      onEvent({ jobId: job.jobId, url: job.url, state: "running" });
      run(job.url, job.jobId, (progress) => onProgress?.(job.jobId, progress))
        .then((outcome) => {
          onEvent({
            jobId: job.jobId,
            url: job.url,
            state: outcome.kind === "capture" ? "done" : outcome.kind === "unchanged" ? "unchanged" : "failed",
            ...(outcome.kind === "failure" ? { failureId: outcome.id } : { captureId: outcome.id }),
            ...(outcome.kind === "unchanged" ? { capturedAt: outcome.capturedAt } : {}),
          });
        })
        .catch((cause) => {
          // run() reports its own failures as outcomes; reaching here is a bug worth seeing
          logger.error("Capture job crashed", { url: job.url, cause: String(cause) });
          onEvent({ jobId: job.jobId, url: job.url, state: "failed" });
        })
        .finally(() => {
          forget(job.jobId);
          inFlight.delete(job);
          running -= 1;
          pump();
        });
    }
  };

  return {
    enqueue: (urls) => {
      const accepted = urls.map((url) => ({ jobId: randomUUID(), url }));
      for (const job of accepted) {
        db.run(`INSERT INTO capture_jobs (id, url, created_at) VALUES (?, ?, ?)`, [job.jobId, job.url, Date.now()]);
        waiting.push(job);
        onEvent({ jobId: job.jobId, url: job.url, state: "queued" });
      }
      pump();
      return accepted;
    },
    pending: () => waiting.length + running,
    jobs: () => [
      ...[...inFlight].map((j) => ({ ...j, state: "running" as const })),
      ...waiting.map((j) => ({ ...j, state: "queued" as const })),
    ],
  };
};

/** Jobs a previous run accepted and never finished. Returns them and clears the list. */
export const takeInterruptedJobs = (db: Database): { id: string; url: string; createdAt: number }[] => {
  const rows = db.query(`SELECT id, url, created_at FROM capture_jobs`).all() as {
    id: string;
    url: string;
    created_at: number;
  }[];
  db.run(`DELETE FROM capture_jobs`);
  return rows.map((r) => ({ id: r.id, url: r.url, createdAt: r.created_at }));
};
