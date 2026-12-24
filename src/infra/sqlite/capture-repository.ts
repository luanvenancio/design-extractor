import { type DatabaseError, StorageError } from "@core/errors/domain";
import { query } from "./query";
import type { Database } from "bun:sqlite";
import { createHash } from "crypto";
import { promises as fs } from "fs";
import { Effect } from "effect";
import type { Capture, CaptureStatus } from "@core/domain/capture";
import type { SiteSnapshot } from "@core/domain/types";
import { deriveSignals, SIGNALS_PRODUCER } from "@core/logic/signals";
import { normalizeUrl } from "@core/logic/url";
import type { BlobStore } from "./blob-store";

export interface SaveCaptureInput {
  readonly snapshot: SiteSnapshot;
  /** The address as it was asked for. The stored `url` is its normalized form. */
  readonly urlRaw?: string;
  readonly screenshotPath: string;
  readonly screenshotExtension?: string;
  readonly videoPath?: string | undefined;
  readonly screenshotSize?: { readonly width: number; readonly height: number };
  readonly captureScale?: number;
  readonly durationMs?: number;
  readonly httpStatus?: number | null;
  readonly status?: CaptureStatus;
  readonly degradedReasons?: readonly string[];
}

export interface CaptureRepository {
  readonly save: (input: SaveCaptureInput) => Effect.Effect<Capture, DatabaseError | StorageError>;
}

/**
 * What makes two captures of one address "the same page": the words and the design signals,
 * never the id, the time or the working paths, which differ on every capture.
 */
export const contentHashOf = (snapshot: SiteSnapshot): string =>
  createHash("sha256").update(JSON.stringify({ meta: snapshot.meta, signals: snapshot.signals })).digest("hex");

/**
 * Writes a harvested snapshot as an immutable Capture: pixels and the
 * serialized snapshot go to the CAS, one row goes to `captures`, and the
 * rule-based signals are stored as an enrichment (re-derivable, so never
 * part of the capture itself).
 */
export const createCaptureRepository = (db: Database, blobs: BlobStore): CaptureRepository => ({
  save: ({
    snapshot,
    urlRaw,
    screenshotPath,
    screenshotExtension = "png",
    videoPath,
    screenshotSize = { width: 0, height: 0 },
    captureScale = 1,
    durationMs,
    httpStatus = null,
    status = "complete",
    degradedReasons = [],
  }) =>
    Effect.gen(function* () {
      const picture = yield* Effect.tryPromise({
        try: () => fs.readFile(screenshotPath),
        catch: (cause) => new StorageError({ operation: "captures.readScreenshot", cause }),
      });
      const screenshotAsset = yield* blobs.put(picture, screenshotExtension);
      // font files go to the store first, so the snapshot can name them there
      const fonts = yield* Effect.forEach(snapshot.look?.fonts ?? [], ({ file, ...face }) =>
        Effect.tryPromise(() => fs.readFile(file!)).pipe(
          Effect.flatMap((bytes) => blobs.put(bytes, "font")),
          Effect.map((asset) => [{ ...face, asset }]),
          Effect.catch(() => Effect.succeed([])),
        ),
      );
      const stored = snapshot.look ? { ...snapshot, look: { ...snapshot.look, fonts: fonts.flat() } } : snapshot;
      const domAsset = yield* blobs.put(Buffer.from(JSON.stringify(stored)), "json");
      // a recording is a bonus: one that cannot be read or stored does not cost the capture
      const videoAsset = videoPath
        ? yield* Effect.tryPromise({ try: () => fs.readFile(videoPath), catch: (cause) => new StorageError({ operation: "captures.readVideo", cause }) }).pipe(
            Effect.flatMap((bytes) => blobs.put(bytes, "webm")),
            Effect.catch(() => Effect.succeed(null)),
          )
        : null;

      return yield* query("captures.save", () => {

        const capture: Capture = {
          id: snapshot.id,
          url: normalizeUrl(snapshot.url) ?? snapshot.url,
          urlRaw: urlRaw ?? snapshot.url,
          contentHash: contentHashOf(snapshot),
          capturedAt: snapshot.timestamp.getTime(),
          status,
          degradedReasons,
          screenshotAsset,
          videoAsset,
          domAsset,
          screenshotWidth: screenshotSize.width,
          screenshotHeight: screenshotSize.height,
          captureScale,
          durationMs: durationMs ?? null,
          httpStatus,
          regions: [],
        };

        db.transaction(() => {
          db.run(
            `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, degraded_reasons, screenshot_asset, video_asset, dom_asset, regions_json, screenshot_width, screenshot_height, capture_scale, duration_ms, http_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              capture.id,
              capture.url,
              capture.urlRaw,
              capture.contentHash,
              capture.capturedAt,
              capture.status,
              JSON.stringify(capture.degradedReasons),
              capture.screenshotAsset,
              capture.videoAsset,
              capture.domAsset,
              JSON.stringify(capture.regions),
              capture.screenshotWidth,
              capture.screenshotHeight,
              capture.captureScale,
              capture.durationMs,
              capture.httpStatus,
            ],
          );
          db.run(
            `INSERT INTO enrichments (capture_id, kind, producer, producer_version, created_at, payload_json)
             VALUES (?, 'signals', ?, ?, ?, ?)`,
            [capture.id, SIGNALS_PRODUCER.producer, SIGNALS_PRODUCER.version, Date.now(), JSON.stringify(deriveSignals(stored, status))],
          );
        })();

        return capture;
      });
    }),
});
