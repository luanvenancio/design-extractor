import { expect, test } from "bun:test";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Effect } from "effect";
import { openDatabase } from "@infra/sqlite/db";
import { getCaptureDetail } from "@infra/sqlite/library-queries";
import { indexCapture } from "./reprocess";

test("tags stored by the retired tagger are neither shown nor searched; others still are", () => {
  const db = openDatabase(path.join(mkdtempSync(path.join(tmpdir(), "tags-")), "library.db"));
  db.run("INSERT INTO captures (id,url,url_raw,content_hash,captured_at,status,screenshot_asset,dom_asset) VALUES ('c','https://a.test/','u','h',1,'complete','a','b')");
  const tag = (producer: string, tags: string[], at: number) =>
    db.run("INSERT INTO enrichments VALUES ('c','visual_tags',?,'v1',?,?)", [producer, at, JSON.stringify({ tags })]);
  const seen = () => {
    Effect.runSync(indexCapture(db, "c"));
    return {
      shown: Effect.runSync(getCaptureDetail(db, "c"))!.tags,
      searched: (db.query("SELECT tags FROM search_fts").get() as { tags: string } | null)?.tags ?? "",
    };
  };
  tag("clip-vit-base-patch32", ["dark theme"], 2);
  expect(seen()).toEqual({ shown: [], searched: "" });
  tag("gemma", ["editorial"], 1);
  expect(seen()).toEqual({ shown: ["editorial"], searched: "editorial" });
});
