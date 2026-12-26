import { query } from "@infra/sqlite/query";
import type { Database } from "bun:sqlite";
import { Cause, Effect, Metric, Queue, Scope } from "effect";
import { modelEnrichmentDuration, modelEnrichments } from "@core/observability/metrics";
import { indexCapture, produceFor, type CaptureRow, type EnrichmentProducer } from "@infra/search/reprocess";

export interface ModelWorker {
  /** Says there is something new to look at. */
  readonly wake: Effect.Effect<void>;
}

export interface ModelWorkerOptions {
  readonly db: Database;
  /** The producers that need a model; empty while the models cannot be loaded. */
  readonly producers: Effect.Effect<readonly EnrichmentProducer<unknown>[]>;
  /** How far a pass over many captures is; null when it is over. Not called for a few captures, which are soon done. */
  readonly onBacklog?: (backlog: { readonly done: number; readonly total: number } | null) => void;
}

/** From how many captures a pass is long enough to be told about. */
export const BACKLOG_WORTH_TELLING = 8;

const keyOf = (id: string, p: EnrichmentProducer<unknown>) => `${id} ${p.kind} ${p.producer} ${p.producerVersion}`;

/**
 * Fills in the results saved captures lack, and their search index, one capture at a time, newest first.
 * What is missing is read from the library itself, so a restart loses nothing.
 */
export const makeModelWorker = (options: ModelWorkerOptions): Effect.Effect<ModelWorker, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { db, producers } = options;
    const wake = yield* Queue.sliding<void>(1);
    /** What failed; not tried again until the server restarts. */
    const failed = new Set<string>();

    /** Every capture without a stored result from one of the producers, or not in the search index, newest first. */
    const listLacking = (all: readonly EnrichmentProducer<unknown>[]) => {
      const missingOne = all
        .map(() => "NOT EXISTS (SELECT 1 FROM enrichments e WHERE e.capture_id = c.id AND e.kind = ? AND e.producer = ? AND e.producer_version = ?)")
        .join(" OR ");
      return db
        .query(`SELECT c.id, c.url, c.dom_asset, c.screenshot_asset FROM captures c WHERE ${missingOne} OR c.id NOT IN (SELECT capture_id FROM search_fts) ORDER BY c.captured_at DESC`)
        .all(...all.flatMap((p) => [p.kind, p.producer, p.producerVersion])) as CaptureRow[];
    };
    const lacking = (all: readonly EnrichmentProducer<unknown>[]) => query("models.lacking", () => listLacking(all));
    const exists = (id: string) => db.query("SELECT 1 FROM captures WHERE id = ?").get(id) !== null;
    /** The producers still to run on a capture; none when it has been deleted since it was listed. */
    const stillMissing = (row: CaptureRow, all: readonly EnrichmentProducer<unknown>[]) => {
      if (!exists(row.id)) return [];
      const has = db.query(`SELECT 1 FROM enrichments WHERE capture_id = ? AND kind = ? AND producer = ? AND producer_version = ?`);
      return all.filter((p) => !failed.has(keyOf(row.id, p)) && !has.get(row.id, p.kind, p.producer, p.producerVersion));
    };

    const missingFor = (row: CaptureRow, all: readonly EnrichmentProducer<unknown>[]) => query("models.missing", () => stillMissing(row, all));

    const fill = (row: CaptureRow, missing: readonly EnrichmentProducer<unknown>[]) =>
      Effect.gen(function* () {
        for (const producer of missing) {
          if (!(yield* query("captures.exists", () => exists(row.id)))) return;
          const counted = (result: "ok" | "error") => Metric.update(Metric.withAttributes(modelEnrichments, { kind: producer.kind, result }), 1);
          yield* Effect.suspend(() => {
            const startedAt = Date.now();
            return produceFor(db, row, producer).pipe(
              Effect.ensuring(Effect.suspend(() => Metric.update(modelEnrichmentDuration, Date.now() - startedAt))),
            );
          }).pipe(
            Effect.andThen(counted("ok")),
            Effect.catchCause((cause) => {
              // the server stopping is not the capture's failure
              if (Cause.hasInterrupts(cause)) return Effect.failCause(cause);
              failed.add(keyOf(row.id, producer));
              return Effect.logWarning("Model enrichment failed", cause).pipe(Effect.andThen(counted("error")));
            }),
            Effect.withSpan("model.enrich", { attributes: { kind: producer.kind, "capture.id": row.id } }),
            Effect.annotateLogs({ kind: producer.kind, captureId: row.id }),
          );
        }
        yield* indexCapture(db, row.id);
      });

    const pass = Effect.gen(function* () {
      // nothing saved, nothing to load the models for
      if (!(yield* query("captures.any", () => db.query("SELECT 1 FROM captures LIMIT 1").get()))) return;
      const all = yield* producers;
      if (!all.length) return;
      let rows = yield* lacking(all);
      // counted down from the most there were: a capture saved meanwhile adds to both
      let total = rows.length;
      const tell = (left: number) => {
        if (total >= BACKLOG_WORTH_TELLING) options.onBacklog?.({ done: total - left, total });
      };
      tell(rows.length);
      for (let i = 0; i < rows.length; i++) {
        // something was saved meanwhile: list again, so the newest still goes first
        if ((yield* Queue.size(wake)) > 0) {
          yield* Queue.take(wake);
          const left = rows.length - i;
          rows = yield* lacking(all);
          total += Math.max(0, rows.length - left);
          i = -1;
          continue;
        }
        const missing = yield* missingFor(rows[i]!, all);
        // with nothing missing this only indexes
        yield* fill(rows[i]!, missing);
        tell(rows.length - i - 1);
      }
    }).pipe(
      Effect.catchCause((cause) => Effect.logWarning("Model results could not be filled in", cause)),
      Effect.ensuring(Effect.sync(() => options.onBacklog?.(null))),
    );

    yield* Effect.forkScoped(Effect.forever(Queue.take(wake).pipe(Effect.andThen(pass))));
    const poke = Effect.sync(() => void Queue.offerUnsafe(wake, undefined));
    yield* poke;
    return { wake: poke };
  });
