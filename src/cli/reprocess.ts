import path from "path";
import { Effect } from "effect";
import { loadEnv } from "@config/env";
import { openDatabase } from "@infra/sqlite/db";
import { createFileBlobStore } from "@infra/sqlite/blob-store";
import { TransformersAIAdapter } from "@infra/external/ai-transformers.adapter";
import type { EnrichmentProducer } from "@infra/search/reprocess";
import { rebuildSearchIndex, reprocessEnrichments } from "@infra/search/reprocess";
import {
  colorPaletteProducer,
  designDescriptionProducer,
  signalsProducer,
  textEmbeddingProducer,
  visualEmbeddingProducer,
  visualTagsProducer,
} from "@infra/search/producers";
import { gemmaLabelsProducerIfAvailable } from "@infra/search/ollama-labels";
import { unwrapOrCrash } from "@shared/result";

// usage: bun src/cli/reprocess.ts [dataDir] [--gemma]      (dataDir defaults to DATA_DIR, then ./data)
// --gemma adds labels from a local Ollama model if one is running (see src/infra/search/ollama-labels.ts); without Ollama it does nothing.
const args = process.argv.slice(2);
const withGemma = args.includes("--gemma");
const dataDir = path.resolve(args.find((a) => !a.startsWith("--")) ?? loadEnv().DATA_DIR);

const db = openDatabase(path.join(dataDir, "library.db"));
const blobs = createFileBlobStore(path.join(dataDir, "blobs"));
const ai = unwrapOrCrash(await TransformersAIAdapter.init(), "AI init failed");

const producers: EnrichmentProducer<unknown>[] = [
  signalsProducer(blobs),
  designDescriptionProducer(blobs),
  colorPaletteProducer(blobs),
  textEmbeddingProducer(blobs, ai),
  visualTagsProducer(blobs, ai),
  visualEmbeddingProducer(blobs, ai),
];

if (withGemma) {
  const gemma = await gemmaLabelsProducerIfAvailable(blobs, {
    ...(process.env.OLLAMA_URL ? { baseUrl: process.env.OLLAMA_URL } : {}),
    ...(process.env.GEMMA_MODEL ? { model: process.env.GEMMA_MODEL } : {}),
  });
  if (gemma) producers.push(gemma);
}

for (const producer of producers) {
  const stats = await Effect.runPromise(reprocessEnrichments(db, producer));
  console.log(`${producer.kind}: processed=${stats.processed} skipped=${stats.skipped}`);
}

console.log(`index rebuilt: ${rebuildSearchIndex(db).indexed} captures`);
