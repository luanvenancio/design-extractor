import { synthesizeDesignDescription } from "@core/logic/analysis";
import type { IAIService } from "@core/domain/ports";
import type { SignalProfile, SiteSnapshot } from "@core/domain/types";
import type { ColorPalettePayload, SignalsPayload } from "@core/domain/capture";
import { deriveSignals, SIGNALS_PRODUCER } from "@core/logic/signals";
import { derivePalette } from "@infra/image/screenshot";
import type { BlobStore } from "@infra/sqlite/blob-store";
import type { EnrichmentProducer } from "./reprocess";

/** Reads the serialized snapshot back out of the CAS (no live site needed). */
const readSnapshot = async (blobs: BlobStore, domAsset: string) =>
  JSON.parse((await blobs.get(domAsset)).toString("utf8")) as {
    meta: { title: string };
    signals: SignalProfile;
  };

export const designDescriptionProducer = (blobs: BlobStore): EnrichmentProducer<{ text: string }> => ({
  kind: "design_description",
  producer: "rule-based",
  producerVersion: "v1",
  compute: async (capture) => {
    const snap = await readSnapshot(blobs, capture.dom_asset);
    return { text: synthesizeDesignDescription(snap.signals, snap.meta.title) };
  },
});

export const textEmbeddingProducer = (
  blobs: BlobStore,
  ai: IAIService,
  model = "all-MiniLM-L6-v2",
): EnrichmentProducer<{ dimensions: number; vector: number[] }> => ({
  kind: "text_embedding",
  producer: model,
  producerVersion: "v1",
  compute: async (capture) => {
    const snap = await readSnapshot(blobs, capture.dom_asset);
    const res = await ai.generateEmbedding(synthesizeDesignDescription(snap.signals, snap.meta.title));
    if (res._tag === "Err") throw new Error(`embedding failed for ${capture.id}`);
    return { dimensions: res.value.length, vector: res.value };
  },
});

/** Model name recorded with each image vector. A different model or crop is a new name here, so old vectors stay beside the new. */
export const VISUAL_EMBEDDING_PRODUCER = { producer: "siglip-base-patch16-224", version: "top-square-v1" } as const;

/** The image model's vector for the top of the screenshot; the "visual" kind of the search index. */
export const visualEmbeddingProducer = (
  blobs: BlobStore,
  ai: IAIService,
): EnrichmentProducer<{ dimensions: number; vector: number[] }> => ({
  kind: "visual_embedding",
  producer: VISUAL_EMBEDDING_PRODUCER.producer,
  producerVersion: VISUAL_EMBEDDING_PRODUCER.version,
  compute: async (capture) => {
    const res = await ai.embedImage(blobs.pathFor(capture.screenshot_asset));
    if (res._tag === "Err") throw new Error(`image embedding failed for ${capture.id}`);
    return { dimensions: res.value.length, vector: res.value };
  },
});

export const visualTagsProducer = (
  blobs: BlobStore,
  ai: IAIService,
  model = "clip-vit-base-patch32",
): EnrichmentProducer<{ tags: string[] }> => ({
  kind: "visual_tags",
  producer: model,
  producerVersion: "v1",
  compute: async (capture) => {
    const res = await ai.classifyImage(blobs.pathFor(capture.screenshot_asset));
    if (res._tag === "Err") throw new Error(`classification failed for ${capture.id}`);
    return { tags: res.value };
  },
});

/** Signals (including page type) re-derived from the stored snapshot, exactly as the capture path writes them. */
export const signalsProducer = (blobs: BlobStore): EnrichmentProducer<SignalsPayload> => ({
  kind: "signals",
  producer: SIGNALS_PRODUCER.producer,
  producerVersion: SIGNALS_PRODUCER.version,
  compute: async (capture) => {
    const snapshot = JSON.parse((await blobs.get(capture.dom_asset)).toString("utf8")) as SiteSnapshot;
    return deriveSignals(snapshot, capture.status === "blocked" ? "blocked" : "complete");
  },
});

/** Colours read from the screenshot's own pixels, each with where it sits on the card picture. */
export const colorPaletteProducer = (blobs: BlobStore): EnrichmentProducer<ColorPalettePayload> => ({
  kind: "color_palette",
  producer: "pixel-quantize",
  producerVersion: "v1",
  compute: async (capture) => derivePalette(blobs.pathFor(capture.screenshot_asset)),
});
