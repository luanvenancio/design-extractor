import { Effect } from "effect";
import { synthesizeDesignDescription } from "@core/logic/analysis";
import type { IModels } from "@core/domain/ports";
import { EnrichmentFailed, StorageError } from "@core/errors/domain";
import type { SignalProfile, SiteSnapshot } from "@core/domain/types";
import type { ColorPalettePayload, SignalsPayload } from "@core/domain/capture";
import { deriveSignals, SIGNALS_PRODUCER } from "@core/logic/signals";
import { derivePalette } from "@infra/image/screenshot";
import type { BlobStore } from "@infra/sqlite/blob-store";
import type { EnrichmentProducer } from "./reprocess";

/** Reads the serialized snapshot back out of the CAS (no live site needed). */
const readSnapshot = <A>(blobs: BlobStore, kind: string, domAsset: string) =>
  Effect.tryPromise({ try: () => blobs.get(domAsset), catch: (cause) => new StorageError({ operation: "readSnapshot", cause }) }).pipe(
    Effect.flatMap((bytes) =>
      Effect.try({ try: () => JSON.parse(bytes.toString("utf8")) as A, catch: (cause) => new EnrichmentFailed({ kind, cause }) }),
    ),
  );

type Described = { meta: { title: string }; signals: SignalProfile };

const describe = (blobs: BlobStore, kind: string, domAsset: string) =>
  readSnapshot<Described>(blobs, kind, domAsset).pipe(
    Effect.flatMap((snap) =>
      Effect.try({
        try: () => synthesizeDesignDescription(snap.signals, snap.meta.title),
        catch: (cause) => new EnrichmentFailed({ kind, cause }),
      }),
    ),
  );

export const designDescriptionProducer = (blobs: BlobStore): EnrichmentProducer<{ text: string }> => ({
  kind: "design_description",
  producer: "rule-based",
  producerVersion: "v1",
  compute: (capture) => Effect.map(describe(blobs, "design_description", capture.dom_asset), (text) => ({ text })),
});

export const textEmbeddingProducer = (
  blobs: BlobStore,
  models: IModels,
  model = "all-MiniLM-L6-v2",
): EnrichmentProducer<{ dimensions: number; vector: number[] }> => ({
  kind: "text_embedding",
  producer: model,
  producerVersion: "v1",
  compute: (capture) =>
    describe(blobs, "text_embedding", capture.dom_asset).pipe(
      Effect.flatMap(models.embedText),
      Effect.map((vector) => ({ dimensions: vector.length, vector })),
    ),
});

/** Model name recorded with each image vector. A different model or crop is a new name here, so old vectors stay beside the new. */
export const VISUAL_EMBEDDING_PRODUCER = { producer: "siglip-base-patch16-224", version: "top-square-v1" } as const;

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

export const visualTagsProducer = (
  blobs: BlobStore,
  models: IModels,
  model = "clip-vit-base-patch32",
): EnrichmentProducer<{ tags: string[] }> => ({
  kind: "visual_tags",
  producer: model,
  producerVersion: "v1",
  compute: (capture) => models.classifyImage(blobs.pathFor(capture.screenshot_asset)).pipe(Effect.map((tags) => ({ tags }))),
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
