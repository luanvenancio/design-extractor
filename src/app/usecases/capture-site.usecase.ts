import type { StorageError } from "@core/errors/domain";
import { query } from "@infra/sqlite/query";
import type { Database } from "bun:sqlite";
import { promises as fs } from "fs";
import { Cause, Effect, Metric } from "effect";
import type { Captured, IHarvester } from "@core/domain/ports";
import type { ProgressSink } from "@core/domain/progress";
import type { CaptureStatus } from "@core/domain/capture";
import { captureFailures } from "@core/observability/metrics";
import { assessCapture } from "@core/logic/assess";
import { normalizeUrl } from "@core/logic/url";
import { judge, readingOf, type VersionFacts } from "@core/logic/considerable-change";
import { deriveSignals } from "@core/logic/signals";
import { derivePalette, topColorShare } from "@infra/image/screenshot";
import { contentHashOf } from "@infra/sqlite/capture-repository";
import { noteSeenAddress, saveLinks } from "@infra/sqlite/site-links";
import { newestVersion } from "@infra/sqlite/version-facts";
import type { CaptureRepository } from "@infra/sqlite/capture-repository";
import type { FailureRepository } from "@infra/sqlite/failure-repository";
import { indexCapture, produceFor, type EnrichmentProducer } from "@infra/search/reprocess";
import { VISUAL_EMBEDDING_PRODUCER } from "@infra/search/producers";
import type { JobOutcome } from "@infra/queue/in-process-queue";

type Deps = {
  readonly db: Database;
  readonly harvester: IHarvester;
  readonly captures: CaptureRepository;
  readonly failures: FailureRepository;
  /** Producers that need no model: always run, in order. */
  readonly quickProducers: readonly EnrichmentProducer<unknown>[];
  /** Tells the model worker there is a new capture; model results are not part of the job. */
  readonly wakeModels: Effect.Effect<void>;
  /** The image model's vector for a screenshot file; null when the model is not available. Used to tell whether a page looks different. */
  readonly embedVisual?: (screenshotPath: string) => Effect.Effect<number[] | null>;
  /** Makes the small card pictures ahead of the first request. A failure here never fails the capture. */
  readonly warmCards?: (screenshotAsset: string) => Effect.Effect<void, StorageError>;
};

/**
 * One capture, start to finish. A site that cannot be captured becomes a stored
 * failure, not an error. Interrupting it during the visit leaves nothing behind;
 * from the save on it runs to the end, and `settled` hears what was stored even
 * when the interrupt is what the caller then sees.
 */
export const makeCaptureSite =
  (deps: Deps) =>
  (url: string, onProgress?: ProgressSink, settled?: (outcome: JobOutcome) => void): Effect.Effect<JobOutcome> =>
    Effect.suspend(() => {
      const { db, harvester, captures, failures } = deps;
      const startedAt = Date.now();

      const done = (outcome: JobOutcome): JobOutcome => {
        settled?.(outcome);
        return outcome;
      };

      const failed = (errorType: string, cause: string, attempts = 1) =>
        failures
          .save({
            url: normalizeUrl(url) ?? url,
            urlRaw: url,
            attemptedAt: startedAt,
            durationMs: Date.now() - startedAt,
            errorType,
            cause,
            attempts,
          })
          .pipe(Effect.map((failure) => done({ kind: "failure", id: failure.id })));

      /** A failure is stored and counted; the job's outcome points at it. */
      const failWith = (errorType: string, cause: string) =>
        Metric.update(Metric.withAttributes(captureFailures, { error: errorType }), 1).pipe(Effect.andThen(failed(errorType, cause)));

      const saveFailed = (cause: unknown) =>
        Effect.logError("Saving a capture failed", Cause.die(cause)).pipe(Effect.andThen(failWith("SaveFailed", String(cause))));

      /** Links that were not read say nothing, so what is stored stays. Failing to store them never costs the capture. */
      const keepLinks = (captureId: string, links: Captured["snapshot"]["links"]): Effect.Effect<void> =>
        links === undefined
          ? Effect.void
          : saveLinks(db, captureId, links).pipe(
              Effect.catchCause((cause) => Effect.logWarning("Menu links could not be saved", cause).pipe(Effect.annotateLogs({ captureId }))),
            );

      /** A redirect to a saved page stores no capture, so the address is noted or it would be offered for ever. */
      const keepAddress = (captureId: string, address: string): Effect.Effect<void> => {
        const asked = normalizeUrl(url) ?? url;
        if (asked === address) return Effect.void;
        return noteSeenAddress(db, asked, captureId).pipe(
          Effect.catchCause((cause) => Effect.logWarning("The requested address could not be saved", cause).pipe(Effect.annotateLogs({ captureId }))),
        );
      };

      /** The new capture, from the database row to the search index. Never half done. */
      const keep = ({ snapshot, paths, diagnostics }: Captured, status: CaptureStatus, reasons: readonly string[], embedding: number[] | null) =>
        Effect.uninterruptible(
          Effect.gen(function* () {
            onProgress?.({ stage: "saving" });
            const saved = yield* captures.save({
              snapshot,
              urlRaw: url,
              screenshotPath: paths.screenshotAbsolute,
              screenshotExtension: diagnostics.screenshotExtension,
              videoPath: paths.videoAbsolute,
              screenshotSize: { width: diagnostics.screenshotWidth, height: diagnostics.screenshotHeight },
              captureScale: diagnostics.captureScale,
              durationMs: diagnostics.durationMs,
              httpStatus: diagnostics.httpStatus,
              status,
              degradedReasons: reasons,
            });
            yield* keepLinks(saved.id, snapshot.links);
            const row = { id: saved.id, url: saved.url, dom_asset: saved.domAsset, screenshot_asset: saved.screenshotAsset };

            if (deps.warmCards)
              yield* deps.warmCards(row.screenshot_asset).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("Card pictures could not be made ahead", cause).pipe(Effect.annotateLogs({ captureId: row.id })),
                ),
              );
            // the vector made for the comparison is the capture's own; the model producer finds it and does not run again
            if (embedding) {
              yield* query("enrichments.insert", () =>
                db.run(
                  `INSERT OR IGNORE INTO enrichments (capture_id, kind, producer, producer_version, created_at, payload_json) VALUES (?, 'visual_embedding', ?, ?, ?, ?)`,
                  [row.id, VISUAL_EMBEDDING_PRODUCER.producer, VISUAL_EMBEDDING_PRODUCER.version, Date.now(), JSON.stringify({ dimensions: embedding.length, vector: embedding })],
                ),
              );
            }
            onProgress?.({ stage: "reading" });
            for (const producer of deps.quickProducers) {
              yield* produceFor(db, row, producer).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("Enrichment failed", cause).pipe(Effect.annotateLogs({ kind: producer.kind, captureId: row.id })),
                ),
              );
            }
            yield* indexCapture(db, row.id);
            done({ kind: "capture", id: row.id });
            // inside the uninterruptible part: a job cancelled now was still saved and needs its model results
            yield* deps.wakeModels;
            return row;
          }).pipe(Effect.withSpan("capture.save")),
        );

      const store = (captured: Captured) =>
        Effect.gen(function* () {
          const { snapshot, paths, diagnostics } = captured;
          const share = yield* Effect.promise(() => topColorShare(paths.screenshotAbsolute));
          const { status, reasons } = assessCapture({
            httpStatus: diagnostics.httpStatus,
            title: snapshot.meta.title,
            hasHeading: snapshot.signals.headingFont.family !== null,
            networkWentIdle: diagnostics.networkWentIdle,
            pageHeight: diagnostics.pageHeight,
            blockPageText: diagnostics.blockPageText,
            nodeCount: snapshot.signals.nodeCount,
            topColorShare: share,
          });

          // An address already in the library is kept again only if the page differs considerably from its
          // newest version; otherwise the visit leaves nothing behind (the working file goes with the visit).
          const address = normalizeUrl(snapshot.url) ?? snapshot.url;
          const prior = yield* newestVersion(db, address);
          let embedding: number[] | null = null;
          if (prior) {
            const embed = deps.embedVisual;
            if (prior.facts.embedding && embed)
              embedding = yield* embed(paths.screenshotAbsolute).pipe(Effect.withSpan("capture.embed"));
            const signals = deriveSignals(snapshot, status);
            const next: VersionFacts = {
              contentHash: contentHashOf(snapshot),
              status,
              pageType: signals.pageType,
              reading: readingOf(signals),
              headingFont: signals.headingFont.family,
              bodyFont: signals.bodyFont.family,
              pageHeight: signals.pageHeight,
              contentWidth: signals.mainContentWidth,
              palette: (yield* Effect.promise(() => derivePalette(paths.screenshotAbsolute))).colors,
              embedding,
            };
            const verdict = judge(prior.facts, next);
            if (!verdict.considerable) {
              // the page was visited all the same: its menu is the newest one known
              yield* keepLinks(prior.id, snapshot.links);
              yield* keepAddress(prior.id, address);
              yield* Effect.logInfo("Capture not kept: not different enough from the newest version").pipe(Effect.annotateLogs({ address, newest: prior.id }));
              return done({ kind: "unchanged", id: prior.id, capturedAt: prior.capturedAt });
            }
            yield* Effect.logInfo("Capture kept as a new version").pipe(Effect.annotateLogs({ address, because: verdict.reasons }));
          }

          const row = yield* keep(captured, status, reasons, embedding);
          return { kind: "capture", id: row.id } as const;
        }).pipe(
          Effect.catch((error) => saveFailed(error.cause)),
          Effect.catchDefect(saveFailed),
          // a failure that cannot even be recorded is for the queue to report
          Effect.orDie,
          // the file is in the blob store now (or the attempt failed); the working copy is not needed
          Effect.ensuring(
            Effect.promise(async () => {
              for (const file of [captured.paths.screenshotAbsolute, captured.paths.videoAbsolute, ...(captured.snapshot.look?.fonts ?? []).map((f) => f.file)]) if (file) await fs.rm(file, { force: true });
            }),
          ),
        );

      return harvester.capture(url, onProgress).pipe(
        Effect.matchCauseEffect({
          onSuccess: store,
          onFailure: (cause) => {
            // a runner that goes down while the job is being stopped is not the page's fault
            const error = Cause.hasInterrupts(cause) ? undefined : cause.reasons.find(Cause.isFailReason)?.error;
            return error ? failWith(error._tag, error.detail).pipe(Effect.orDie) : (Effect.failCause(cause) as Effect.Effect<never>);
          },
        }),
      );
    });
