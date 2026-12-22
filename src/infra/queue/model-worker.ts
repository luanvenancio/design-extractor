import type { Database } from "bun:sqlite";
import { Effect, Queue, Scope, Semaphore } from "effect";
import type { ILogger } from "@core/domain/ports";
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
  readonly logger: ILogger;
}

const keyOf = (id: string, p: EnrichmentProducer<unknown>) => `${id} ${p.kind} ${p.producer} ${p.producerVersion}`;

/**
 * Fills in the model results saved captures lack, one capture at a time, newest first.
 * What is missing is read from the library itself, so a restart loses nothing.
 */
export const makeModelWorker = (options: ModelWorkerOptions): Effect.Effect<ModelWorker, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { db, producers, permit, logger } = options;
    const wake = yield* Queue.sliding<void>(1);
    /** What failed; not tried again until the server restarts. */
    const failed = new Set<string>();

    /** Every capture without a stored result from one of the producers, newest first. */
    const lacking = (all: readonly EnrichmentProducer<unknown>[]) => {
      const missingOne = all
        .map(() => "NOT EXISTS (SELECT 1 FROM enrichments e WHERE e.capture_id = c.id AND e.kind = ? AND e.producer = ? AND e.producer_version = ?)")
        .join(" OR ");
      return db
        .query(`SELECT c.id, c.url, c.dom_asset, c.screenshot_asset FROM captures c WHERE ${missingOne} ORDER BY c.captured_at DESC`)
        .all(...all.flatMap((p) => [p.kind, p.producer, p.producerVersion])) as CaptureRow[];
    };
    const exists = (id: string) => db.query("SELECT 1 FROM captures WHERE id = ?").get(id) !== null;
    /** The producers still to run on a capture; none when it has been deleted since it was listed. */
    const missingFor = (row: CaptureRow, all: readonly EnrichmentProducer<unknown>[]) => {
      if (!exists(row.id)) return [];
      const has = db.query(`SELECT 1 FROM enrichments WHERE capture_id = ? AND kind = ? AND producer = ? AND producer_version = ?`);
      return all.filter((p) => !failed.has(keyOf(row.id, p)) && !has.get(row.id, p.kind, p.producer, p.producerVersion));
    };

    const fill = (row: CaptureRow, missing: readonly EnrichmentProducer<unknown>[]) =>
      Effect.gen(function* () {
        for (const producer of missing) {
          yield* permit.withPermits(1)(Effect.tryPromise(() => produceFor(db, row, producer))).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                failed.add(keyOf(row.id, producer));
                logger.warn("Model enrichment failed", { kind: producer.kind, id: row.id, cause: String(error.cause) });
              }),
            ),
          );
        }
        // the capture may have been deleted while the models were busy
        if (exists(row.id)) indexCapture(db, row.id);
      });

    const pass = Effect.gen(function* () {
      // nothing saved, nothing to load the models for
      if (!db.query("SELECT 1 FROM captures LIMIT 1").get()) return;
      const all = yield* Effect.tryPromise(producers);
      if (!all.length) return;
      let rows = lacking(all);
      for (let i = 0; i < rows.length; i++) {
        // something was saved meanwhile: list again, so the newest still goes first
        if ((yield* Queue.size(wake)) > 0) {
          yield* Queue.take(wake);
          rows = lacking(all);
          i = -1;
          continue;
        }
        const missing = missingFor(rows[i]!, all);
        if (missing.length) yield* fill(rows[i]!, missing);
      }
    }).pipe(
      Effect.catchCause((cause) => Effect.sync(() => logger.warn("Model results could not be filled in", { cause: String(cause) }))),
    );

    yield* Effect.forkScoped(Effect.forever(Queue.take(wake).pipe(Effect.andThen(pass))));
    const poke = Effect.sync(() => void Queue.offerUnsafe(wake, undefined));
    yield* poke;
    return { wake: poke };
  });
