import type { Database } from "bun:sqlite";
import { Cause, Effect, Metric, Queue, Scope, Semaphore } from "effect";
import { modelEnrichmentDuration, modelEnrichments } from "@core/observability/metrics";
import { indexCapture, produceFor, type CaptureRow, type EnrichmentProducer } from "@infra/search/reprocess";

export interface ModelWorker {
  /** Says there is something new to look at. */
  readonly wake: Effect.Effect<void>;
}

export interface ModelWorkerOptions {
  readonly db: Database;
  /** The producers that need a model; empty while the models cannot be loaded. */
  readonly producers: () => Promise<readonly EnrichmentProducer<unknown>[]>;
  /** One permit: model inference runs one at a time, whoever asks. */
  readonly permit: Semaphore.Semaphore;
}

const keyOf = (id: string, p: EnrichmentProducer<unknown>) => `${id} ${p.kind} ${p.producer} ${p.producerVersion}`;

/**
 * Fills in the model results saved captures lack, one capture at a time, newest first.
 * What is missing is read from the library itself, so a restart loses nothing.
 */
export const makeModelWorker = (options: ModelWorkerOptions): Effect.Effect<ModelWorker, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { db, producers, permit } = options;
    const wake = yield* Queue.sliding<void>(1);
    /** What failed; not tried again until the server restarts. */
    const failed = new Set<string>();

    const nextLacking = (all: readonly EnrichmentProducer<unknown>[]) => {
      const rows = db.query("SELECT id, url, dom_asset, screenshot_asset FROM captures ORDER BY captured_at DESC").all() as CaptureRow[];
      const has = db.query(`SELECT 1 FROM enrichments WHERE capture_id = ? AND kind = ? AND producer = ? AND producer_version = ?`);
      for (const row of rows) {
        const missing = all.filter((p) => !failed.has(keyOf(row.id, p)) && !has.get(row.id, p.kind, p.producer, p.producerVersion));
        if (missing.length) return { row, missing };
      }
      return null;
    };

    const fill = (row: CaptureRow, missing: readonly EnrichmentProducer<unknown>[]) =>
      Effect.gen(function* () {
        for (const producer of missing) {
          const counted = (result: "ok" | "error") => Metric.update(Metric.withAttributes(modelEnrichments, { kind: producer.kind, result }), 1);
          yield* permit.withPermits(1)(
            Effect.suspend(() => {
              const startedAt = Date.now();
              return Effect.tryPromise(() => produceFor(db, row, producer)).pipe(
                Effect.ensuring(Effect.suspend(() => Metric.update(modelEnrichmentDuration, Date.now() - startedAt))),
              );
            }),
          ).pipe(
            Effect.andThen(counted("ok")),
            Effect.catch((error) => {
              failed.add(keyOf(row.id, producer));
              return Effect.logWarning("Model enrichment failed", Cause.die(error.cause)).pipe(Effect.andThen(counted("error")));
            }),
            Effect.withSpan("model.enrich", { attributes: { kind: producer.kind, "capture.id": row.id } }),
            Effect.annotateLogs({ kind: producer.kind, captureId: row.id }),
          );
        }
        // the capture may have been deleted while the models were busy
        if (db.query("SELECT 1 FROM captures WHERE id = ?").get(row.id)) indexCapture(db, row.id);
      });

    const pass = Effect.gen(function* () {
      // nothing saved, nothing to load the models for
      if (!db.query("SELECT 1 FROM captures LIMIT 1").get()) return;
      const all = yield* Effect.tryPromise(producers);
      if (!all.length) return;
      for (let next = nextLacking(all); next; next = nextLacking(all)) yield* fill(next.row, next.missing);
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Model results could not be filled in", cause)),
    );

    yield* Effect.forkScoped(Effect.forever(Queue.take(wake).pipe(Effect.andThen(pass))));
    const poke = Effect.sync(() => void Queue.offerUnsafe(wake, undefined));
    yield* poke;
    return { wake: poke };
  });
