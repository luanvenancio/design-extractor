import { VISUAL_EMBEDDING_PRODUCER } from "@infra/search/producers";
import { describe, expect, it } from "bun:test";
import { Deferred, Effect, Exit, Fiber, Scope } from "effect";
import { existsSync, mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import sharp from "sharp";
import type { Captured, IHarvester } from "@core/domain/ports";
import { NavigationFailed, RunnerFailed, type HarvestError } from "@core/errors/harvest";
import { makeCaptureQueue, type JobOutcome } from "@infra/queue/in-process-queue";
import { createFileBlobStore } from "@infra/sqlite/blob-store";
import { contentHashOf, createCaptureRepository, type CaptureRepository } from "@infra/sqlite/capture-repository";
import { recordLogs } from "@infra/observability/testing";
import { openDatabase } from "@infra/sqlite/db";
import { createFailureRepository } from "@infra/sqlite/failure-repository";
import { deleteCapture, getSitePages } from "@infra/sqlite/library-queries";
import { readLinks } from "@infra/sqlite/site-links";
import { makeCaptureSite } from "./capture-site.usecase";

const URL_A = "https://a.example/";
/** A capture never reads links on their own; the fakes only need to satisfy the port. */
const noLinks: Pick<IHarvester, "links"> = { links: () => Effect.die("not used by a capture") };

const build = async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "use-"));
  const db = openDatabase(":memory:");
  const blobs = createFileBlobStore(path.join(dir, "blobs"));
  const failures = createFailureRepository(db);
  const captures = createCaptureRepository(db, blobs);
  const shot = path.join(dir, "shot.jpg");

  /** What a visit leaves behind: the screenshot file and what was read from the page. */
  const visit = async (id: string): Promise<Captured> => {
    await sharp({ create: { width: 640, height: 1200, channels: 3, background: "#f2f2f2" } }).jpeg().toFile(shot);
    return {
      snapshot: {
        id,
        url: URL_A,
        timestamp: new Date(),
        meta: { title: "A", seoDescription: null },
        designDescription: "",
        signals: {
          domDepth: 5,
          nodeCount: 100,
          pageHeight: 1200,
          mainContentWidth: 640,
          typographyRatio: 2,
          interactiveElements: 2,
          dominantColors: ["#f2f2f2"],
          headingFont: { family: "Inter", weight: 600 },
          bodyFont: { family: "Inter", weight: 400 },
        },
      },
      paths: { screenshotRelative: shot, screenshotAbsolute: shot },
      diagnostics: {
        finalUrl: URL_A,
        httpStatus: 200,
        networkWentIdle: true,
        blockPageText: false,
        pageHeight: 1200,
        screenshotWidth: 640,
        screenshotHeight: 1200,
        captureScale: 1,
        screenshotExtension: "jpg",
        durationMs: 1,
        attempts: 1,
      },
    };
  };
  const harvester: IHarvester = { ...noLinks, capture: () => Effect.promise(() => visit("cap-1")) };
  const deps = { db, harvester, captures, failures, quickProducers: [], wakeModels: Effect.void };
  const count = (table: string) => (db.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { db, deps, captures, failures, shot, visit, count };
};

const until = async (what: () => boolean) => {
  for (let i = 0; i < 200 && !what(); i++) await Bun.sleep(5);
  expect(what()).toBe(true);
};

describe("capture use case", () => {
  it("saves a capture", async () => {
    const t = await build();
    let woken = 0;
    const outcome = await Effect.runPromise(makeCaptureSite({ ...t.deps, wakeModels: Effect.sync(() => void (woken += 1)) })(URL_A));
    expect([outcome, woken]).toEqual([{ kind: "capture", id: "cap-1" }, 1]);
    expect([t.count("captures"), existsSync(t.shot)]).toEqual([1, false]);
  });

  it("stores a failure with the error's tag", async () => {
    const t = await build();
    const harvester: IHarvester = { ...noLinks, capture: (url) => Effect.fail(new NavigationFailed({ url, detail: "net::ERR_NAME_NOT_RESOLVED" })) };
    const outcome = await Effect.runPromise(makeCaptureSite({ ...t.deps, harvester })(URL_A));
    expect(outcome.kind).toBe("failure");
    expect(Effect.runSync(t.failures.list()).map((f) => [f.errorType, f.cause])).toEqual([["NavigationFailed", "net::ERR_NAME_NOT_RESOLVED"]]);
  });

  it("interrupting during the visit stores nothing and removes the working file", async () => {
    const t = await build();
    await Effect.runPromise(makeCaptureSite(t.deps)(URL_A));
    t.db.run(
      `INSERT INTO enrichments (capture_id, kind, producer, producer_version, created_at, payload_json) VALUES ('cap-1', 'visual_embedding', '${VISUAL_EMBEDDING_PRODUCER.producer}', '${VISUAL_EMBEDDING_PRODUCER.version}', 0, '{"dimensions":2,"vector":[1,0]}')`,
    );
    let comparing = false;
    const site = makeCaptureSite({
      ...t.deps,
      harvester: { ...noLinks, capture: () => Effect.promise(() => t.visit("cap-2")) },
      embedVisual: () => Effect.sync(() => void (comparing = true)).pipe(Effect.andThen(Effect.never)),
    });
    const fiber = Effect.runFork(site(URL_A));
    await until(() => comparing);
    await Effect.runPromise(Fiber.interrupt(fiber));
    expect([t.count("captures"), t.count("capture_failures"), existsSync(t.shot)]).toEqual([1, 0, false]);
  });

  it("interrupting during the save still returns the capture", async () => {
    const t = await build();
    let saving = false;
    const captures: CaptureRepository = {
      save: (input) =>
        Effect.sync(() => (saving = true)).pipe(Effect.andThen(Effect.sleep("50 millis")), Effect.andThen(t.captures.save(input))),
    };
    const settled: JobOutcome[] = [];
    let woken = 0;
    const wakeModels = Effect.sync(() => void (woken += 1));
    const fiber = Effect.runFork(makeCaptureSite({ ...t.deps, captures, wakeModels })(URL_A, undefined, (o) => settled.push(o)));
    await until(() => saving);
    await Effect.runPromise(Fiber.interrupt(fiber));
    expect(settled).toEqual([{ kind: "capture", id: "cap-1" }]);
    expect(woken).toBe(1);
    expect([t.count("captures"), existsSync(t.shot)]).toEqual([1, false]);
  });

  it("shutdown leaves the job queued and stores no failure", async () => {
    const t = await build();
    const scope = Scope.makeUnsafe();
    const answer = Deferred.makeUnsafe<Captured, HarvestError>();
    let asked = false;
    // the runner is acquired first, as in the server, so it is closed after the queue
    await Effect.runPromise(
      Scope.addFinalizer(scope, Deferred.fail(answer, new RunnerFailed({ url: URL_A, detail: "closed" }))),
    );
    const site = makeCaptureSite({
      ...t.deps,
      harvester: { ...noLinks, capture: () => Effect.sync(() => (asked = true)).pipe(Effect.andThen(Deferred.await(answer))) },
    });
    const queue = await Effect.runPromise(
      makeCaptureQueue({ db: t.db, defaultPages: 1, run: site, onEvent: () => {}, onInterrupted: () => Effect.void }).pipe(Scope.provide(scope), Effect.provide(recordLogs().layer)),
    );
    await Effect.runPromise(queue.enqueue([URL_A]));
    await until(() => asked);
    await Effect.runPromise(Scope.close(scope, Exit.void));
    expect(t.db.query("SELECT state, attempts FROM capture_jobs").all()).toEqual([{ state: "queued", attempts: 0 }]);
    expect(t.count("capture_failures")).toBe(0);
  });

  const LINKS = [{ href: "https://a.example/pricing", text: "Pricing" }];
  const visiting = (t: Awaited<ReturnType<typeof build>>, id: string, links: NonNullable<Captured["snapshot"]["links"]>): IHarvester => ({
    ...noLinks,
    capture: () =>
      Effect.promise(async () => {
        const captured = await t.visit(id);
        return { ...captured, snapshot: { ...captured.snapshot, links } };
      }),
  });

  it("keeps the menu links of a new capture", async () => {
    const t = await build();
    await Effect.runPromise(makeCaptureSite({ ...t.deps, harvester: visiting(t, "cap-1", LINKS) })(URL_A));
    expect(readLinks(t.db, "cap-1")).toEqual(LINKS);
  });

  it("keeps the links of an unchanged recapture on the prior capture", async () => {
    const t = await build();
    await Effect.runPromise(makeCaptureSite({ ...t.deps, harvester: visiting(t, "cap-1", []) })(URL_A));
    const outcome = await Effect.runPromise(makeCaptureSite({ ...t.deps, harvester: visiting(t, "cap-2", LINKS) })(URL_A));
    expect(outcome.kind).toBe("unchanged");
    expect([readLinks(t.db, "cap-1"), readLinks(t.db, "cap-2")]).toEqual([LINKS, null]);
  });

  it("stores an empty list for a page without links", async () => {
    const t = await build();
    await Effect.runPromise(makeCaptureSite({ ...t.deps, harvester: visiting(t, "cap-1", []) })(URL_A));
    expect(readLinks(t.db, "cap-1")).toEqual([]);
  });

  it("leaves a capture whose links could not be read as never read", async () => {
    const t = await build();
    await Effect.runPromise(makeCaptureSite(t.deps)(URL_A));
    expect(readLinks(t.db, "cap-1")).toBeNull();
  });

  it("keeps the earlier links when an unchanged recapture could not read them", async () => {
    const t = await build();
    await Effect.runPromise(makeCaptureSite({ ...t.deps, harvester: visiting(t, "cap-1", LINKS) })(URL_A));
    const unread: IHarvester = { ...noLinks, capture: () => Effect.promise(() => t.visit("cap-2")) };
    const outcome = await Effect.runPromise(makeCaptureSite({ ...t.deps, harvester: unread })(URL_A));
    expect(outcome.kind).toBe("unchanged");
    expect(readLinks(t.db, "cap-1")).toEqual(LINKS);
  });

  it("keeps and indexes a capture whose links cannot be saved, on a first visit and a later one", async () => {
    const t = await build();
    t.db.run("DROP TABLE site_links");
    const site = makeCaptureSite({ ...t.deps, harvester: visiting(t, "cap-1", LINKS) });
    expect(await Effect.runPromise(site(URL_A))).toEqual({ kind: "capture", id: "cap-1" });
    expect((await Effect.runPromise(site(URL_A))).kind).toBe("unchanged");
    expect([t.count("search_fts"), t.count("capture_failures")]).toEqual([1, 0]);
  });

  it("forgets the links of a deleted capture", async () => {
    const t = await build();
    await Effect.runPromise(makeCaptureSite({ ...t.deps, harvester: visiting(t, "cap-1", LINKS) })(URL_A));
    Effect.runSync(deleteCapture(t.db, "cap-1"));
    expect([readLinks(t.db, "cap-1"), t.count("site_links")]).toEqual([null, 0]);
  });

  it("stops offering an address that led to an unchanged saved page, until that capture is deleted", async () => {
    const t = await build();
    const old = "https://a.example/old";
    const site = makeCaptureSite({ ...t.deps, harvester: visiting(t, "cap-1", [{ href: old, text: "Old" }]) });
    await Effect.runPromise(site(URL_A));
    const offered = () => Effect.runSync(getSitePages(t.db, "cap-1", []))!.candidates.map((c) => c.url);
    expect(offered()).toEqual([old]);
    expect((await Effect.runPromise(site(`${old}/`))).kind).toBe("unchanged");
    expect(offered()).toEqual([]);
    Effect.runSync(deleteCapture(t.db, "cap-1"));
    expect(t.count("seen_addresses")).toBe(0);
  });

  it("remembers no address that is the stored one", async () => {
    const t = await build();
    const site = makeCaptureSite(t.deps);
    await Effect.runPromise(site(URL_A));
    await Effect.runPromise(site("https://www.a.example"));
    expect(t.count("seen_addresses")).toBe(0);
  });

  it("does not fail a capture when the address cannot be remembered", async () => {
    const t = await build();
    const site = makeCaptureSite(t.deps);
    await Effect.runPromise(site(URL_A));
    t.db.run("DROP TABLE seen_addresses");
    expect((await Effect.runPromise(site("https://a.example/old"))).kind).toBe("unchanged");
    expect(t.count("capture_failures")).toBe(0);
  });

  it("leaves the links out of the content hash", async () => {
    const t = await build();
    const { snapshot } = await t.visit("cap-1");
    expect(contentHashOf({ ...snapshot, links: LINKS })).toBe(contentHashOf(snapshot));
  });
});
