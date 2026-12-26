/**
 * Search quality on a real library, with the real models: how often an expected site is in the first five.
 * usage: bun eval/real.ts <library folder> [queries.json]
 * Read-only in effect, but opening a library applies pending schema changes: point it at a copy.
 */
import path from "path";
import { Effect } from "effect";
import { MIN_VISUAL_SCORE, makeSearch } from "@app/usecases/search-library.usecase";
import { loadEnv, modelsDirOf } from "@config/env";
import { makeModelFiles } from "@infra/external/model-files";
import { TransformersAIAdapter } from "@infra/external/ai-transformers.adapter";
import { openDatabase } from "@infra/sqlite/db";
import { createFailureRepository } from "@infra/sqlite/failure-repository";

const [dir, file = path.join(import.meta.dir, "real-queries.json")] = process.argv.slice(2);
if (!dir) throw new Error("usage: bun eval/real.ts <library folder> [queries.json]");

const queries = (await Bun.file(file).json()) as { q: string; expect: string[] }[];
const db = openDatabase(path.join(dir, "library.db"));
const modelsDir = modelsDirOf({ ...loadEnv(), DATA_DIR: dir });
await makeModelFiles(modelsDir).get(() => {});
const models = await TransformersAIAdapter.init(modelsDir);
const vector = (run: () => Promise<number[]>) => Effect.promise(run);
const { search } = makeSearch({
  db,
  failures: createFailureRepository(db),
  minVectorScore: 0.3,
  minVisualScore: MIN_VISUAL_SCORE,
  embed: (text) => vector(() => models.generateEmbedding(text)),
  embedVisual: (text) => vector(() => models.embedTextForImages(text)),
});

const hostOf = (id: string) =>
  new URL((db.query("SELECT url FROM captures WHERE id = ?").get(id) as { url: string }).url).hostname.replace(/^www\./, "");

let hits = 0;
let reciprocal = 0;
for (const { q, expect } of queries) {
  const found = (await Effect.runPromise(search({ q, limit: 5 }))).hits.map((h) => hostOf(h.id));
  const rank = found.findIndex((host) => expect.includes(host));
  if (rank >= 0) (hits += 1), (reciprocal += 1 / (rank + 1));
  else console.log(`miss  "${q}"  wanted ${expect.join(" | ")}  got ${found.join(", ") || "nothing"}`);
}
console.log(`in the first five: ${hits}/${queries.length}   mean reciprocal rank: ${(reciprocal / queries.length).toFixed(2)}`);
