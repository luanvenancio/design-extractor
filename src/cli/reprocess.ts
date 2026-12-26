import path from "path";
import { Cause, Effect } from "effect";
import { loadEnv, modelsDirOf } from "@config/env";
import { makeModelFiles } from "@infra/external/model-files";
import { openDatabase } from "@infra/sqlite/db";
import { createFileBlobStore } from "@infra/sqlite/blob-store";
import { TransformersAIAdapter } from "@infra/external/ai-transformers.adapter";
import type { EnrichmentProducer } from "@infra/search/reprocess";
import { rebuildSearchIndex, reprocessEnrichments } from "@infra/search/reprocess";
import {
  colorPaletteProducer,
  designDescriptionProducer,
  pageTextProducer,
  signalsProducer,
  textEmbeddingProducer,
  visualEmbeddingProducer,
} from "@infra/search/producers";
import { sectionsProducer } from "@infra/search/sections";
import { gemmaLabelsProducerIfAvailable } from "@infra/search/ollama-labels";
import { makeModels } from "@infra/external/models";
import { observability } from "@infra/observability/observability";

// usage: bun src/cli/reprocess.ts [dataDir] [--gemma]      (dataDir defaults to DATA_DIR, then ./data)
// --gemma adds labels from a local Ollama model if one is running (see src/infra/search/ollama-labels.ts); without Ollama it does nothing.
const args = process.argv.slice(2);
const withGemma = args.includes("--gemma");
const dataDir = path.resolve(args.find((a) => !a.startsWith("--")) ?? loadEnv().DATA_DIR);

const db = openDatabase(path.join(dataDir, "library.db"));
const blobs = createFileBlobStore(path.join(dataDir, "blobs"));
// loaded up front, so a broken install stops the run before anything is written
const modelsDir = modelsDirOf({ ...loadEnv(), DATA_DIR: dataDir });
const files = makeModelFiles(modelsDir);
if (!files.present()) console.log(`Getting the search models (${Math.round(files.progress().total / 1e6)} MB) into ${modelsDir}`);
const backend = await files.get(() => {}).then(() => TransformersAIAdapter.init(modelsDir)).catch(async (error) => {
  await Effect.runPromise(Effect.logFatal("The models could not be loaded", Cause.die(error)).pipe(Effect.provide(observability())));
  process.exit(1);
});
const models = await Effect.runPromise(makeModels({ load: async () => backend }));

const producers: EnrichmentProducer<unknown>[] = [
  signalsProducer(blobs),
  designDescriptionProducer(blobs),
  colorPaletteProducer(blobs),
  pageTextProducer(blobs),
  textEmbeddingProducer(blobs, models),
  visualEmbeddingProducer(blobs, models),
  sectionsProducer(blobs, models),
];

if (withGemma) {
  const gemma = await gemmaLabelsProducerIfAvailable(blobs, {
    ...(process.env.OLLAMA_URL ? { baseUrl: process.env.OLLAMA_URL } : {}),
    ...(process.env.GEMMA_MODEL ? { model: process.env.GEMMA_MODEL } : {}),
  });
  if (gemma) producers.push(gemma);
}

for (const producer of producers) {
  const stats = await Effect.runPromise(reprocessEnrichments(db, producer).pipe(Effect.provide(observability())));
  console.log(`${producer.kind}: processed=${stats.processed} skipped=${stats.skipped}`);
}

console.log(`index rebuilt: ${(await Effect.runPromise(rebuildSearchIndex(db))).indexed} captures`);
