import path from "path";
import { Effect } from "effect";
import { loadEnv } from "@config/env";
import { openDatabase } from "@infra/sqlite/db";
import { deleteCapture } from "@infra/sqlite/library-queries";
import { prunableVersions } from "@infra/sqlite/version-facts";

// usage: bun src/cli/prune-versions.ts [dataDir] [--apply]      (dataDir defaults to DATA_DIR, then ./data)
// Lists the versions that would not have been saved under the "differs considerably" rule
// (src/core/logic/considerable-change.ts): of each run of near-identical versions of an address
// only the newest stays. Nothing is deleted without --apply. The pictures in the blob store stay.
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const dataDir = path.resolve(args.find((a) => !a.startsWith("--")) ?? loadEnv().DATA_DIR);

const db = openDatabase(path.join(dataDir, "library.db"));
const total = (db.query(`SELECT COUNT(*) AS n FROM captures`).get() as { n: number }).n;
const { prunable } = await Effect.runPromise(prunableVersions(db));

const byUrl = new Map<string, typeof prunable>();
for (const p of prunable) byUrl.set(p.url, [...(byUrl.get(p.url) ?? []), p]);
for (const [url, list] of byUrl) {
  console.log(`${url}: ${list.length} of its versions would go`);
  for (const p of list) console.log(`  ${new Date(p.capturedAt).toISOString()}  ${p.id}  (the newer ${p.keptInstead.slice(0, 8)} stays)`);
}
console.log(`\n${prunable.length} of ${total} versions in ${dataDir} would not have been saved.`);

if (!apply) {
  console.log("Dry run. Nothing was deleted. Run again with --apply to delete them.");
} else {
  for (const p of prunable) await Effect.runPromise(deleteCapture(db, p.id));
  console.log(`Deleted ${prunable.length} versions.`);
}
