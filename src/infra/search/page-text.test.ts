import { expect, test } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Effect } from "effect";
import { createFileBlobStore } from "@infra/sqlite/blob-store";
import { openDatabase } from "@infra/sqlite/db";
import { hybridSearch } from "./hybrid-search";
import { pageTextProducer } from "./producers";
import { indexCapture, produceFor } from "./reprocess";

const dir = () => mkdtempSync(path.join(tmpdir(), "page-text-"));

const save = async (db: ReturnType<typeof openDatabase>, blobs: ReturnType<typeof createFileBlobStore>, id: string, snapshot: object) => {
  const dom = await Effect.runPromise(blobs.put(Buffer.from(JSON.stringify(snapshot)), "json"));
  db.run(
    "INSERT INTO captures (id,url,url_raw,content_hash,captured_at,status,screenshot_asset,dom_asset) VALUES (?,?,?,'h',1,'complete','png:x',?)",
    [id, `https://${id}.test/`, `https://${id}.test/`, dom],
  );
  await Effect.runPromise(produceFor(db, { id, url: "", dom_asset: dom, screenshot_asset: "png:x" }, pageTextProducer(blobs)));
  await Effect.runPromise(indexCapture(db, id));
};

test("a page is found by what it says, and a note outranks that", async () => {
  const db = openDatabase(path.join(dir(), "library.db"));
  const blobs = createFileBlobStore(dir());
  await save(db, blobs, "said", { text: "Ship your changelog in minutes" });
  await save(db, blobs, "noted", { text: "Nothing related" });
  await save(db, blobs, "old", {});
  db.run("UPDATE search_fts SET annotations_text = 'great changelog' WHERE capture_id = 'noted'");
  const found = Effect.runSync(hybridSearch(db, { text: '"changelog"*' })).map((r) => r.captureId);
  expect(found).toEqual(["noted", "said"]);
});
