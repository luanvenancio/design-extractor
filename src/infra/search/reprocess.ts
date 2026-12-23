import type { Database } from "bun:sqlite";
import { Effect, Stream } from "effect";
import { RETIRED_TAGGER, type EnrichmentKind, type FontSignal } from "@core/domain/capture";
import { DISPOSABLE_INDEX_TABLES, wipeDisposableIndexes } from "@infra/sqlite/schema";
import { addressWords, facetText, fontStyle, fontText } from "./index-words";
import { hexToHsl } from "./palette-match";
import { noteOf } from "@infra/sqlite/library-queries";
import { query } from "@infra/sqlite/query";
import type { AiError, DatabaseError, EnrichmentFailed, StorageError } from "@core/errors/domain";

export interface CaptureRow {
  readonly id: string;
  readonly url: string;
  readonly dom_asset: string;
  readonly screenshot_asset: string;
  readonly status?: string;
}

export interface EnrichmentProducer<TPayload> {
  readonly kind: EnrichmentKind;
  readonly producer: string;
  readonly producerVersion: string;
  readonly compute: (capture: CaptureRow) => Effect.Effect<TPayload, ProducerError>;
}

export type ProducerError = AiError | StorageError | EnrichmentFailed;

/**
 * Runs one producer on one capture and stores the result, unless a row for
 * this exact (capture, kind, producer, producerVersion) already exists.
 * Returns whether it wrote. Shared by the batch reprocess and the capture path.
 */
export const produceFor = <TPayload>(
  db: Database,
  capture: CaptureRow,
  producer: EnrichmentProducer<TPayload>,
): Effect.Effect<boolean, ProducerError | DatabaseError> =>
  Effect.gen(function* () {
    const existing = yield* query("enrichments.find", () =>
      db
        .query(`SELECT 1 FROM enrichments WHERE capture_id = ? AND kind = ? AND producer = ? AND producer_version = ?`)
        .get(capture.id, producer.kind, producer.producer, producer.producerVersion),
    );
    if (existing) return false;

    const payload = yield* producer.compute(capture);
    // nothing is stored if, while the producer was working, the capture was deleted or another caller made this result
    return yield* query(
      "enrichments.insert",
      () =>
        db.run(
          `INSERT OR IGNORE INTO enrichments (capture_id, kind, producer, producer_version, created_at, payload_json)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM captures WHERE id = ?1)`,
          [capture.id, producer.kind, producer.producer, producer.producerVersion, Date.now(), JSON.stringify(payload)],
        ).changes > 0,
    );
  });

/**
 * Re-derives one enrichment kind for every capture, without ever reading
 * (or needing) the live site again — only `captures` and its CAS blobs are
 * consulted. Writes are additive: a row already present for this exact
 * (capture, kind, producer, producerVersion) is left alone, so re-running
 * the same producer twice is a no-op, and swapping in a new producer
 * version never clobbers the old one — both stay queryable side by side
 * until rebuildSearchIndex() picks a winner.
 *
 * This is fatia 3 of the Effect migration from specs/nucleo-do-produto/06:
 * a Stream-based batch job, decoupled from the live capture path, so a
 * mistake here can't break ingestion.
 */
export const reprocessEnrichments = <TPayload>(
  db: Database,
  producer: EnrichmentProducer<TPayload>,
  options?: { readonly concurrency?: number },
): Effect.Effect<{ readonly processed: number; readonly skipped: number }, ProducerError | DatabaseError> =>
  Effect.gen(function* () {
    const captures = yield* query(
      "captures.all",
      () => db.query("SELECT id, url, dom_asset, screenshot_asset, status FROM captures").all() as CaptureRow[],
    );

    let processed = 0;
    let skipped = 0;

    yield* Stream.fromIterable(captures).pipe(
      Stream.mapEffect(
        (capture) =>
          Effect.gen(function* () {
            const wrote = yield* produceFor(db, capture, producer);
            if (!wrote) {
              skipped += 1;
              return;
            }
            processed += 1;
          }),
        { concurrency: options?.concurrency ?? 3 },
      ),
      Stream.runDrain,
    );

    return { processed, skipped };
  });

/**
 * Writes one capture's rows in the search index from its latest enrichments.
 * Replaces whatever the index held for it, so it is safe to call again after
 * a new enrichment arrives.
 */
const writeIndex = (db: Database, captureId: string): void => {
  for (const table of DISPOSABLE_INDEX_TABLES) db.run(`DELETE FROM ${table} WHERE capture_id = ?`, [captureId]);

  const latest = (kind: EnrichmentKind) =>
    db
      .query(
        `SELECT payload_json, producer FROM enrichments
         WHERE capture_id = ? AND kind = ? AND producer != ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(captureId, kind, RETIRED_TAGGER) as { payload_json: string; producer: string } | null;

  const description = latest("design_description");
  const tags = latest("visual_tags");
  const pageText = latest("page_text");
  const signals = latest("signals");
  const palette = latest("color_palette");
  const textEmbedding = latest("text_embedding");
  const visualEmbedding = latest("visual_embedding");

  const signalsPayload = signals
    ? (JSON.parse(signals.payload_json) as {
        title?: string;
        seoDescription?: string | null;
        typographyRatio: number;
        pageType: string | null;
        headingFont?: FontSignal;
        bodyFont?: FontSignal;
      })
    : null;
  const palettePayload = palette ? (JSON.parse(palette.payload_json) as { buckets: string[] }) : null;
  const capture = db.query("SELECT url FROM captures WHERE id = ?").get(captureId) as { url: string } | null;
  // deleted meanwhile: its old rows are gone above and it gets no new ones
  if (!capture) return;

  if (description || tags || signals || pageText || noteOf(db, captureId)) {
    const descriptionPayload = description ? (JSON.parse(description.payload_json) as { text: string }) : null;
    const tagsPayload = tags ? (JSON.parse(tags.payload_json) as { tags: string[] }) : null;
    db.run(
      `INSERT INTO search_fts (capture_id, title, description, tags, annotations_text, address, fonts, facets, seo, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        captureId,
        signalsPayload?.title ?? "",
        descriptionPayload?.text ?? "",
        (tagsPayload?.tags ?? []).join(", "),
        noteOf(db, captureId),
        addressWords(capture.url),
        fontText(signalsPayload?.headingFont, signalsPayload?.bodyFont),
        facetText(signalsPayload?.pageType ?? null, palettePayload?.buckets?.[0] ?? null),
        signalsPayload?.seoDescription ?? "",
        pageText ? (JSON.parse(pageText.payload_json) as { text: string }).text : "",
      ],
    );
  }

  if (textEmbedding) {
    const payload = JSON.parse(textEmbedding.payload_json) as { vector: number[] };
    db.run(`INSERT INTO search_vectors (capture_id, kind, producer, vector_json) VALUES (?, 'text', ?, ?)`, [
      captureId,
      textEmbedding.producer,
      JSON.stringify(payload.vector),
    ]);
  }
  if (visualEmbedding) {
    const payload = JSON.parse(visualEmbedding.payload_json) as { vector: number[] };
    db.run(`INSERT INTO search_vectors (capture_id, kind, producer, vector_json) VALUES (?, 'visual', ?, ?)`, [
      captureId,
      visualEmbedding.producer,
      JSON.stringify(payload.vector),
    ]);
  }

  if (signals || palette) {
    db.run(
      `INSERT INTO search_facets (capture_id, dominant_color_bucket, page_type, density_bucket, typography_ratio, updated_at, heading_font, body_font, font_style)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        captureId,
        palettePayload?.buckets?.[0] ?? null,
        signalsPayload?.pageType ?? null,
        null,
        signalsPayload?.typographyRatio ?? null,
        Date.now(),
        signalsPayload?.headingFont?.family ?? null,
        signalsPayload?.bodyFont?.family ?? null,
        fontStyle(signalsPayload?.headingFont?.family ?? signalsPayload?.bodyFont?.family),
      ],
    );
    for (const color of (palette ? (JSON.parse(palette.payload_json) as { colors: { hex: string; share: number }[] }).colors : []) ?? []) {
      const hsl = hexToHsl(color.hex);
      if (hsl) {
        db.run("INSERT INTO search_colors (capture_id, hex, share, hue, sat, light) VALUES (?, ?, ?, ?, ?, ?)", [
          captureId,
          color.hex,
          color.share,
          hsl.hue,
          hsl.sat,
          hsl.light,
        ]);
      }
    }
  }
};

/** Replaces what the search index holds for one capture. */
export const indexCapture = (db: Database, captureId: string): Effect.Effect<void, DatabaseError> =>
  query("index.capture", () => writeIndex(db, captureId));

/**
 * Rebuilds search_fts / search_vectors / search_facets purely from the
 * latest enrichment rows. Never touches captures/enrichments. Safe to call
 * after wiping the index tables entirely, or after reprocessEnrichments
 * added a new producer version for some kind.
 */
export const rebuildSearchIndex = (db: Database): Effect.Effect<{ readonly indexed: number }, DatabaseError> =>
  query("index.rebuild", () => {
    wipeDisposableIndexes(db);
    const captureIds = (db.query("SELECT id FROM captures").all() as { id: string }[]).map((r) => r.id);
    for (const id of captureIds) writeIndex(db, id);
    return { indexed: captureIds.length };
  });
