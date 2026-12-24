import { describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Effect } from "effect";
import sharp from "sharp";
import { loadEnv } from "@config/env";
import { recordLogs } from "@infra/observability/testing";
import { createFileBlobStore } from "@infra/sqlite/blob-store";
import { createCaptureRepository } from "@infra/sqlite/capture-repository";
import { openDatabase } from "@infra/sqlite/db";
import { createLibrary } from "./composition-root";


describe("library shutdown", () => {
  it("stops the queue while the database is still open, so a running job goes back in the queue", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "library-"));
    const library = createLibrary(loadEnv({ DATA_DIR: dir }), { onJobEvent: () => {}, observability: recordLogs().layer });
    // nothing listens on this port; the shutdown arrives long before the visit could matter
    await Effect.runPromise(library.queue.enqueue(["http://127.0.0.1:9/"]));
    await library.shutdown();

    const db = new Database(path.join(dir, "library.db"));
    expect(db.query("SELECT state, attempts FROM capture_jobs").all()).toEqual([{ state: "queued", attempts: 0 }]);
    db.close();
  });
});

/** A library as a killed process leaves it: the capture is committed, nothing made after the save is there. */
const halfSavedCapture = async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "library-"));
  const shot = path.join(dir, "shot.png");
  writeFileSync(shot, await sharp({ create: { width: 40, height: 40, channels: 3, background: "#3366cc" } }).png().toBuffer());
  const db = openDatabase(path.join(dir, "library.db"));
  await Effect.runPromise(
    createCaptureRepository(db, createFileBlobStore(path.join(dir, "blobs"))).save({
      screenshotPath: shot,
      snapshot: {
        id: "half",
        url: "https://half.example",
        timestamp: new Date(),
        meta: { title: "Half saved", seoDescription: null },
        designDescription: "",
        signals: {
          domDepth: 5,
          nodeCount: 100,
          pageHeight: 800,
          mainContentWidth: null,
          typographyRatio: 2.5,
          interactiveElements: 2,
          dominantColors: ["#36c"],
          headingFont: { family: null, weight: null },
          bodyFont: { family: null, weight: null },
        },
      },
    }),
  );
  db.close();
  return dir;
};

describe("library startup", () => {
  it("finishes a capture cut off after its save, even when no model loads", async () => {
    const dir = await halfSavedCapture();
    const library = createLibrary(loadEnv({ DATA_DIR: dir }), {
      onJobEvent: () => {},
      observability: recordLogs().layer,
      loadModels: () => Promise.reject(new Error("no models here")),
    });
    const kinds = () => (library.db.query("SELECT kind FROM enrichments ORDER BY kind").all() as { kind: string }[]).map((r) => r.kind);
    const indexed = () => library.db.query("SELECT capture_id FROM search_fts").all();
    for (let i = 0; i < 100 && !indexed().length; i++) await Bun.sleep(20);

    expect(kinds()).toEqual(["color_palette", "design_description", "look", "page_text", "signals"]);
    expect(indexed()).toEqual([{ capture_id: "half" }]);
    await library.shutdown();
  });
});
