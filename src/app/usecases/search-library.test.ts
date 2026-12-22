import { Effect } from "effect";
import { describe, expect, it } from "bun:test";
import { openDatabase } from "@infra/sqlite/db";
import { makeSearch, makeSearchLibrary } from "./search-library.usecase";

describe("search ranking", () => {
  it("puts a capture whose note holds every search word above one that only looks alike", async () => {
    const db = openDatabase(":memory:");
    const add = (id: string, note: string, vector: number[]) => {
      db.run(
        `INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, degraded_reasons, screenshot_asset, dom_asset, regions_json)
         VALUES (?1, ?1, ?1, ?1, 1, 'complete', '[]', 'a', 'b', '[]')`,
        [id],
      );
      db.run("INSERT INTO search_fts (capture_id, title, annotations_text) VALUES (?, '', ?)", [id, note]);
      db.run("INSERT INTO search_vectors (capture_id, kind, producer, vector_json) VALUES (?, 'visual', 'test', ?)", [id, JSON.stringify(vector)]);
    };
    add("lookalike", "", [1, 0]);
    add("noted", "solves onboarding for teams", [0, 1]);
    add("half", "onboarding only", [0, 1]);
    const search = makeSearchLibrary({
      db,
      failures: { list: () => Effect.succeed([]) } as never,
      embed: () => Effect.succeed(null),
      embedVisual: () => Effect.succeed([1, 0]),
      minVectorScore: 0.3,
    });
    const { hits } = await Effect.runPromise(search({ q: "solves onboarding", limit: 10 }));
    expect(hits.map((h) => h.id)).toEqual(["noted", "lookalike", "half"]);
  });
});

describe("search service", () => {
  it("has no similar list for a capture that does not exist", async () => {
    const search = makeSearch({ db: openDatabase(":memory:"), failures: { list: () => Effect.succeed([]) } as never, embed: () => Effect.succeed(null), minVectorScore: 0.3 });
    expect(await Effect.runPromise(search.similar("missing", 24))).toBeNull();
  });
});
