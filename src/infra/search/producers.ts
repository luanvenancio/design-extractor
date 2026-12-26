import { Effect } from "effect";
import { synthesizeDesignDescription } from "@core/logic/analysis";
import { summarizeLook, type Look, type RawLook } from "@core/logic/look";
import type { IModels } from "@core/domain/ports";
import { EnrichmentFailed } from "@core/errors/domain";
import type { SignalProfile, SiteSnapshot } from "@core/domain/types";
import type { ColorPalettePayload, SignalsPayload } from "@core/domain/capture";
import { deriveSignals, SIGNALS_PRODUCER } from "@core/logic/signals";
import { derivePalette } from "@infra/image/screenshot";
import type { BlobStore } from "@infra/sqlite/blob-store";
import type { EnrichmentProducer } from "./reprocess";

/** Reads the serialized snapshot back out of the CAS (no live site needed). */
const readSnapshot = <A>(blobs: BlobStore, kind: string, domAsset: string) =>
  blobs.get(domAsset).pipe(
    Effect.flatMap((bytes) =>
      Effect.try({ try: () => JSON.parse(bytes.toString("utf8")) as A, catch: (cause) => new EnrichmentFailed({ kind, cause }) }),
    ),
  );

type Described = { meta: { title: string; seoDescription?: string | null }; signals: SignalProfile };

const describe = (blobs: BlobStore, kind: string, domAsset: string) =>
  readSnapshot<Described>(blobs, kind, domAsset).pipe(
    Effect.flatMap((snap) =>
      Effect.try({
        try: () => synthesizeDesignDescription(snap.signals, snap.meta.title, snap.meta.seoDescription),
        catch: (cause) => new EnrichmentFailed({ kind, cause }),
      }),
    ),
  );

/** How the page is shaped; nothing for captures made before it was measured. */
export const lookProducer = (blobs: BlobStore): EnrichmentProducer<Look | null> => ({
  kind: "look",
  producer: "dom-shape",
  producerVersion: "v1",
  compute: (capture) => Effect.map(readSnapshot<{ look?: RawLook }>(blobs, "look", capture.dom_asset), (s) => (s.look ? summarizeLook(s.look) : null)),
});

/** The page's visible text, from the snapshot; empty for captures made before it was kept. */
export const pageTextProducer = (blobs: BlobStore): EnrichmentProducer<{ text: string }> => ({
  kind: "page_text",
  producer: "snapshot",
  producerVersion: "v1",
  compute: (capture) => Effect.map(readSnapshot<{ text?: string }>(blobs, "page_text", capture.dom_asset), (s) => ({ text: s.text ?? "" })),
});

export const designDescriptionProducer = (blobs: BlobStore): EnrichmentProducer<{ text: string }> => ({
  kind: "design_description",
  producer: "rule-based",
  producerVersion: "v2",
  compute: (capture) => Effect.map(describe(blobs, "design_description", capture.dom_asset), (text) => ({ text })),
});

export const textEmbeddingProducer = (
  blobs: BlobStore,
  models: IModels,
  model = "all-MiniLM-L6-v2",
): EnrichmentProducer<{ dimensions: number; vector: number[] }> => ({
  kind: "text_embedding",
  producer: model,
  // v3: the 8-bit weights
  producerVersion: "v3",
  compute: (capture) =>
    describe(blobs, "text_embedding", capture.dom_asset).pipe(
      Effect.flatMap(models.embedText),
      Effect.map((vector) => ({ dimensions: vector.length, vector })),
    ),
});

/** Model name recorded with each image vector. A different model or crop is a new name here, so old vectors stay beside the new. */
export const VISUAL_EMBEDDING_PRODUCER = { producer: "siglip-base-patch16-224-q4", version: "top-square-v1" } as const;

/** The image model's vector for the top of the screenshot; the "visual" kind of the search index. */
export const visualEmbeddingProducer = (
  blobs: BlobStore,
  models: IModels,
): EnrichmentProducer<{ dimensions: number; vector: number[] }> => ({
  kind: "visual_embedding",
  producer: VISUAL_EMBEDDING_PRODUCER.producer,
  producerVersion: VISUAL_EMBEDDING_PRODUCER.version,
  compute: (capture) =>
    models.embedImage(blobs.pathFor(capture.screenshot_asset)).pipe(Effect.map((vector) => ({ dimensions: vector.length, vector }))),
});

/** Signals (including page type) re-derived from the stored snapshot, exactly as the capture path writes them. */
export const signalsProducer = (blobs: BlobStore): EnrichmentProducer<SignalsPayload> => ({
  kind: "signals",
  producer: SIGNALS_PRODUCER.producer,
  producerVersion: SIGNALS_PRODUCER.version,
  compute: (capture) =>
    readSnapshot<SiteSnapshot>(blobs, "signals", capture.dom_asset).pipe(
      Effect.flatMap((snapshot) =>
        Effect.try({
          try: () => deriveSignals(snapshot, capture.status === "blocked" ? "blocked" : "complete"),
          catch: (cause) => new EnrichmentFailed({ kind: "signals", cause }),
        }),
      ),
    ),
});

/** Colours read from the screenshot's own pixels, each with where it sits on the card picture. */
export const colorPaletteProducer = (blobs: BlobStore): EnrichmentProducer<ColorPalettePayload> => ({
  kind: "color_palette",
  producer: "pixel-quantize",
  producerVersion: "v1",
  compute: (capture) =>
    Effect.tryPromise({
      try: () => derivePalette(blobs.pathFor(capture.screenshot_asset)),
      catch: (cause) => new EnrichmentFailed({ kind: "color_palette", cause }),
    }),
});
