import { describe, expect, it } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { Effect } from "effect";
import { openDatabase } from "./db";
import { createFileBlobStore } from "./blob-store";
import { createCaptureRepository } from "./capture-repository";
import { rebuildSearchIndex, reprocessEnrichments } from "@infra/search/reprocess";
import { designDescriptionProducer } from "@infra/search/producers";

describe("CaptureRepository", () => {
  it("stores blobs, capture row and signals; description is re-derivable from the CAS alone", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cap-"));
    const shot = path.join(dir, "s.png");
    writeFileSync(shot, "fake-png");
    const db = openDatabase(":memory:");
    const blobs = createFileBlobStore(path.join(dir, "blobs"));

    const res = await Effect.runPromise(createCaptureRepository(db, blobs).save({
      screenshotPath: shot,
      snapshot: {
        id: "c1",
        url: "https://a.example",
        timestamp: new Date(),
        meta: { title: "A", seoDescription: null },
        designDescription: "",
        signals: {
          domDepth: 5,
          nodeCount: 100,
          pageHeight: 1,
          mainContentWidth: null,
          typographyRatio: 2.5,
          interactiveElements: 2,
          dominantColors: ["#fff"],
          headingFont: { family: null, weight: null },
          bodyFont: { family: null, weight: null },
        },
      },
    }));
    expect(res.id).toBe("c1");
    expect(db.query("SELECT COUNT(*) n FROM captures").get()).toEqual({ n: 1 });

    const stats = await Effect.runPromise(reprocessEnrichments(db, designDescriptionProducer(blobs)));
    expect(stats.processed).toBe(1);
    expect(Effect.runSync(rebuildSearchIndex(db)).indexed).toBe(1);
  });
});
