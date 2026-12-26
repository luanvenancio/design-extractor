import { beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, existsSync, writeFileSync, mkdirSync, readdirSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import sharp from "sharp";
import { Effect, Scope } from "effect";
import { makeSearch } from "@app/usecases/search-library.usecase";
import type { Library } from "@infra/composition-root";
import { colorPaletteProducer, designDescriptionProducer } from "@infra/search/producers";
import { indexCapture, produceFor } from "@infra/search/reprocess";
import { createFileBlobStore } from "@infra/sqlite/blob-store";
import { createCaptureRepository } from "@infra/sqlite/capture-repository";
import { recordLogs } from "@infra/observability/testing";
import { openDatabase } from "@infra/sqlite/db";
import { saveLinks } from "@infra/sqlite/site-links";
import { createFailureRepository } from "@infra/sqlite/failure-repository";
import { makeCaptureQueue, type JobEvent } from "@infra/queue/in-process-queue";
import { NavigationFailed } from "@core/errors/harvest";
import { createApiHandler } from "../handlers";

const hints = { articles: 0, codeBlocks: 0, priceMatches: 0, cartControls: 0, forms: 0, headings: 3, images: 5, links: 20, words: 400 };

/** Requests against the API, without a server. */
const client = (library: Library) => {
  const { handler } = createApiHandler(library);
  return { request: (path: string, init?: RequestInit) => handler(new Request("http://x/api" + path, init)) };
};

const build = async (findLinks: Library["findLinks"] = () => Effect.die("no browser in these tests")) => {
  const dir = mkdtempSync(path.join(tmpdir(), "api-"));
  const derivedDir = path.join(dir, "derived");
  mkdirSync(derivedDir);
  const db = openDatabase(":memory:");
  const blobs = createFileBlobStore(path.join(dir, "blobs"));
  const failures = createFailureRepository(db);

  // a 640 x 2400 page: dark header band on a light body, so the palette has two real colours
  const shot = path.join(dir, "shot.jpg");
  const band = await sharp({ create: { width: 640, height: 300, channels: 3, background: "#101010" } }).png().toBuffer();
  await sharp({ create: { width: 640, height: 2400, channels: 3, background: "#f2f2f2" } })
    .composite([{ input: band, top: 0, left: 0 }])
    .jpeg()
    .toFile(shot);

  const saved = await Effect.runPromise(createCaptureRepository(db, blobs).save({
    snapshot: {
      id: "cap-1",
      url: "https://www.acme.example/pricing/?utm_source=x",
      timestamp: new Date(1_700_000_000_000),
      meta: { title: "Acme pricing for teams", seoDescription: "Plans for teams" },
      designDescription: "",
      signals: {
        domDepth: 12,
        nodeCount: 900,
        pageHeight: 2400,
        mainContentWidth: 640,
        typographyRatio: 2.4,
        interactiveElements: 30,
        dominantColors: ["#f2f2f2", "#101010"],
        headingFont: { family: "Inter", weight: 600 },
        bodyFont: { family: "Inter", weight: 400 },
        hints,
      },
    },
    urlRaw: "https://www.acme.example/pricing/?utm_source=x",
    screenshotPath: shot,
    screenshotExtension: "jpg",
    screenshotSize: { width: 640, height: 2400 },
    captureScale: 2,
    durationMs: 9000,
    httpStatus: 200,
    status: "partial",
    degradedReasons: ["no_h1"],
  }));
  const row = { id: "cap-1", url: saved.url, dom_asset: saved.domAsset, screenshot_asset: saved.screenshotAsset };
  await Effect.runPromise(produceFor(db, row, designDescriptionProducer(blobs)));
  await Effect.runPromise(produceFor(db, row, colorPaletteProducer(blobs)));
  Effect.runSync(indexCapture(db, "cap-1"));

  Effect.runSync(failures.save({ id: "fail-1", url: "https://nope.example", urlRaw: "https://nope.example", attemptedAt: 1_800_000_000_000, durationMs: 400, errorType: "NavigationFailed", cause: "page.goto: net::ERR_NAME_NOT_RESOLVED at https://nope.example/", attempts: 1 }));

  const events: JobEvent[] = [];
  const queue = Effect.runSync(
    makeCaptureQueue({
      db,
      defaultPages: 2,
      run: (url) => Effect.succeed({ kind: "failure" as const, id: `f-${url}` }),
      onEvent: (e) => events.push(e),
      onInterrupted: () => Effect.void,
          }).pipe(Scope.provide(Scope.makeUnsafe())),
  );
  const prepared: string[] = [];
  const library: Library = {
    db,
    blobs,
    failures,
    queue,
    search: makeSearch({ db, failures, embed: () => Effect.succeed(null), minVectorScore: 0.3 }),
    dir: "library",
    derivedDir,
    prepareModels: Effect.sync(() => void prepared.push("asked")),
    preparePictures: Effect.void,
    modelsStatus: () => ({ at: "stopped", done: 5, total: 10 }),
    queryVectors: () => Effect.succeed({ picture: null, words: null }),
    findLinks,
    observability: recordLogs().layer,
    shutdown: async () => {},
  };
  /** Another capture, of any address at any time. */
  const capture = (id: string, url: string, at: number, urlRaw = url) =>
    Effect.runPromise(createCaptureRepository(db, blobs).save({
      snapshot: {
        id,
        url,
        timestamp: new Date(at),
        meta: { title: id, seoDescription: "" },
        designDescription: "",
        signals: { domDepth: 1, nodeCount: 1, pageHeight: 2400, mainContentWidth: 640, typographyRatio: 1, interactiveElements: 0, dominantColors: [], headingFont: { family: null, weight: null }, bodyFont: { family: null, weight: null }, hints },
      },
      urlRaw,
      screenshotPath: shot,
      screenshotExtension: "jpg",
      screenshotSize: { width: 640, height: 2400 },
      captureScale: 2,
      durationMs: 1,
      httpStatus: 200,
      status: "complete",
      degradedReasons: [],
    }));
  return { api: client(library), library, events, derivedDir, capture, prepared };
};

describe("api", () => {
  let ctx: Awaited<ReturnType<typeof build>>;
  beforeAll(async () => {
    ctx = await build();
  });

  const get = (p: string) => ctx.api.request(p);

  it("lists captures and failures together, newest first, with no pixels", async () => {
    const body = (await (await get("/captures")).json()) as { data: Record<string, unknown>[]; meta: { count: number } };
    expect(body.meta.count).toBe(2);
    expect(body.data.map((d) => d.kind)).toEqual(["failure", "capture"]);
    const capture = body.data[1]!;
    expect(capture).toMatchObject({
      id: "cap-1",
      url: "https://acme.example/pricing",
      title: "Acme pricing for teams",
      status: "partial",
      width: 640,
      height: 2400,
      scale: 2,
    });
    expect(body.data[0]).toMatchObject({ id: "fail-1", reason: "The address could not be found." });
  });

  it("says which program and library this is, so the desktop window knows its own server", async () => {
    expect(await (await get("/app")).json()).toEqual({ app: "design-extractor", library: "library" });
  });

  it("says where the search models are, and asks for them again", async () => {
    expect(await (await get("/models")).json()).toEqual({ at: "stopped", done: 5, total: 10 });
    const again = await ctx.api.request("/models", { method: "POST" });
    expect(again.status).toBe(202);
    await Bun.sleep(5);
    expect(ctx.prepared).toEqual(["asked"]);
  });

  it("returns one capture in full: reasons in words, palette with positions, signals", async () => {
    const detail = (await (await get("/captures/cap-1")).json()) as any;
    expect(detail.reasons).toEqual([{ code: "no_h1", text: expect.stringContaining("heading") }]);
    expect(detail.durationMs).toBe(9000);
    expect(detail.signals.headingFont.family).toBe("Inter");
    expect(detail.palette.colors.length).toBeGreaterThanOrEqual(2);
    for (const c of detail.palette.colors) {
      expect(c.hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeLessThanOrEqual(1);
    }
    expect(detail.palette.buckets).toEqual(["light"]);
    expect((await get("/captures/missing")).status).toBe(404);
  });

  it("serves the top of the page at a card width, never taller than 1.7 times its width, and keeps it", async () => {
    const res = await get("/captures/cap-1/image?w=240");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta.width).toBe(240);
    expect(meta.height).toBe(Math.round(240 * 1.7));
    expect(existsSync(ctx.derivedDir)).toBe(true);
    expect((await get("/captures/cap-1/image?w=241")).status).toBe(400);
    expect((await get("/captures/missing/image?w=240")).status).toBe(404);
  });

  it("keeps a note with the site, finds it by its words, and clears it", async () => {
    const put = (id: string, note: string) =>
      ctx.api.request(`/captures/${id}/note`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note }) });
    const noteOf = async () => ((await (await get("/captures/cap-1")).json()) as { note: string }).note;
    const found = async () => ((await (await get("/search?q=zebrafish")).json()) as { data: unknown[] }).data.length;

    expect(await noteOf()).toBe("");
    expect((await put("cap-1", "  solves zebrafish onboarding ")).status).toBe(200);
    expect(await noteOf()).toBe("solves zebrafish onboarding");
    expect(await found()).toBe(1);

    expect((await put("cap-1", "")).status).toBe(200);
    expect(await noteOf()).toBe("");
    expect(await found()).toBe(0);
    expect((await put("missing", "x")).status).toBe(404);
  });

  it("serves the whole page at the size of the panel, and keeps it", async () => {
    const res = await get("/captures/cap-1/screenshot?size=panel");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    // never enlarged: this screenshot is 640 wide
    expect([res.headers.get("content-type"), meta.width, meta.height]).toEqual(["image/jpeg", 640, 2400]);
    expect(readdirSync(ctx.derivedDir).some((f) => f.endsWith(".page.jpg"))).toBe(true);
  });

  it("serves the whole screenshot", async () => {
    const res = await get("/captures/cap-1/screenshot");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect([meta.width, meta.height]).toEqual([640, 2400]);
  });

  it("answers a filter on its own without ranking, and words by text", async () => {
    const byStatus = (await (await get("/search?status=partial")).json()) as any;
    expect(byStatus.data).toEqual([{ id: "cap-1", kind: "capture", score: null, versions: 1, matched: 1 }]);

    const failed = (await (await get("/search?status=failed")).json()) as any;
    expect(failed.data).toEqual([{ id: "fail-1", kind: "failure", score: null }]);

    const words = (await (await get("/search?q=pricing")).json()) as any;
    expect(words.data[0]).toMatchObject({ id: "cap-1", kind: "capture" });
    expect(words.data[0].score).toBeGreaterThan(0);

    const none = (await (await get("/search?q=zebra")).json()) as any;
    expect(none.data).toEqual([]);

    expect((await get("/search")).status).toBe(400);
    expect((await get("/search?type=nonsense")).status).toBe(400);
  });

  it("queues one job per valid link and says which it refused", async () => {
    const res = await ctx.api.request("/captures", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ urls: ["linear.app", "https://stripe.com", "javascript:alert(1)"] }),
    });
    expect(res.status).toBe(202);
    const body = (await res.json()) as any;
    expect(body.jobs.map((j: any) => j.url)).toEqual(["https://linear.app/", "https://stripe.com/"]);
    expect(body.rejected).toEqual(["javascript:alert(1)"]);

    const bad = await ctx.api.request("/captures", { method: "POST", body: JSON.stringify({ urls: ["nope"] }) });
    expect(bad.status).toBe(400);
  });

  it("keeps the error bodies", async () => {
    const answer = async (path: string, init?: RequestInit) => {
      const res = await ctx.api.request(path, init);
      return [res.status, ((await res.json()) as { error: string }).error];
    };
    expect(await answer("/captures/cap-1/note", { method: "PUT", body: "{}" })).toEqual([400, "Send { note: string } of at most 2000 characters"]);
    expect(await answer("/search?q=a&limit=0")).toEqual([400, "Invalid query"]);
    expect(await answer("/search")).toEqual([400, "Invalid query"]);
    expect(await answer("/search?q=a&q=b")).toEqual([400, "Invalid query"]);
    expect(await answer("/captures/nope")).toEqual([404, "Capture not found"]);
  });

  it("removes a failure once", async () => {
    expect((await ctx.api.request("/failures/fail-1", { method: "DELETE" })).status).toBe(204);
    expect((await ctx.api.request("/failures/fail-1", { method: "DELETE" })).status).toBe(404);
  });
});

describe("api: controlling captures", () => {
  const send = (api: Awaited<ReturnType<typeof build>>["api"], method: string, path: string, body?: unknown) =>
    api.request(path, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });

  /** A paused library with two links waiting. */
  const paused = async () => {
    const { api } = await build();
    await send(api, "PATCH", "/queue", { paused: true });
    const res = await send(api, "POST", "/captures", { urls: ["https://a.example", "https://b.example"] });
    return { api, jobs: ((await res.json()) as { jobs: { jobId: string }[] }).jobs };
  };

  it("pauses, resumes and reports counts", async () => {
    const { api } = await paused();
    const status = (await (await send(api, "GET", "/queue")).json()) as any;
    expect(status).toMatchObject({ paused: true, pages: 2, perSite: 1, counts: { queued: 2, running: 0 } });
    const resumed = (await (await send(api, "PATCH", "/queue", { paused: false, perSite: 2 })).json()) as any;
    expect(resumed).toMatchObject({ paused: false, perSite: 2 });
  });

  it("refuses a limit of 0 or 9", async () => {
    const { api } = await build();
    for (const body of [{ pages: 0 }, { pages: 9 }, { perSite: 0 }, { perSite: 9 }, { pause: true }, null]) {
      const res = await send(api, "PATCH", "/queue", body);
      expect([res.status, typeof ((await res.json()) as any).error]).toEqual([400, "string"]);
    }
  });

  it("cancels one job, then 404 for it", async () => {
    const { api, jobs } = await paused();
    expect((await send(api, "DELETE", `/jobs/${jobs[0]!.jobId}`)).status).toBe(204);
    const again = await send(api, "DELETE", `/jobs/${jobs[0]!.jobId}`);
    expect([again.status, await again.json()]).toEqual([404, { error: "Job not found" }]);
  });

  it("cancels all queued", async () => {
    const { api } = await paused();
    expect(await (await send(api, "DELETE", "/jobs")).json()).toEqual({ cancelled: 2 });
    expect(await (await send(api, "GET", "/jobs")).json()).toEqual({ data: [] });
  });
});

describe("api: the pages of a site", () => {
  it("says which site each card is on, how many pages it has and when the address was first captured", async () => {
    const { api, library, capture } = await build();
    await capture("cap-2", "https://acme.example/pricing", 1_750_000_000_000);
    await capture("cap-3", "https://blog.acme.example/", 1_600_000_000_000);
    Effect.runSync(library.failures.save({ id: "fail-2", url: "https://shop.acme.example/", urlRaw: "https://shop.acme.example", attemptedAt: 1, durationMs: 1, errorType: "NavigationFailed", cause: "x", attempts: 1 }));
    const byId = async (query: string) => {
      const { data } = (await (await api.request(`/captures${query}`)).json()) as { data: { id: string }[] };
      return Object.fromEntries(data.map((d) => [d.id, d]));
    };

    const all = await byId("?all=1");
    const pricing = { site: "acme.example", pages: 2, firstCapturedAt: 1_700_000_000_000 };
    expect(all["cap-1"]).toMatchObject(pricing);
    expect(all["cap-2"]).toMatchObject(pricing);
    expect(all["cap-3"]).toMatchObject({ site: "acme.example", pages: 2, firstCapturedAt: 1_600_000_000_000 });
    expect(all["fail-2"]).toMatchObject({ site: "acme.example" });
    expect(all["fail-1"]).toMatchObject({ site: "nope.example" });
    expect((await byId("?ids=cap-1"))["cap-1"]).toMatchObject(pricing);
  });

  it("says the site of a job, in its events and in the open jobs", async () => {
    const { api, events } = await build();
    const headers = { "content-type": "application/json" };
    await api.request("/queue", { method: "PATCH", headers, body: JSON.stringify({ paused: true }) });
    await api.request("/captures", { method: "POST", headers, body: JSON.stringify({ urls: ["https://docs.a.example/start"] }) });
    expect(events).toMatchObject([{ state: "queued", site: "a.example" }]);
    expect(await (await api.request("/jobs")).json()).toMatchObject({ data: [{ state: "queued", site: "a.example" }] });
  });
});

describe("api: the pages to offer", () => {
  type Pages = { links: string; saved: unknown[]; candidates: { url: string; label: string }[] };

  it("offers the menu's pages that are neither saved nor waiting, and lists the saved ones", async () => {
    const { api, library, capture } = await build();
    await capture("old", "https://acme.example/about", 1_600_000_000_000);
    await capture("new", "https://acme.example/about", 1_750_000_000_000);
    await capture("moved", "https://acme.example/docs/intro", 1_740_000_000_000, "https://www.acme.example/docs/");
    await capture("other", "https://other.example/", 1_750_000_000_000);
    const headers = { "content-type": "application/json" };
    await api.request("/queue", { method: "PATCH", headers, body: JSON.stringify({ paused: true }) });
    await api.request("/captures", { method: "POST", headers, body: JSON.stringify({ urls: ["https://www.acme.example/blog/"] }) });
    Effect.runSync(
      saveLinks(
        library.db,
        "cap-1",
        ["/pricing", "/about", "/docs", "/docs/intro", "/blog", "/careers"].map((p) => ({ href: `https://acme.example${p}`, text: "" })),
      ),
    );

    expect((await (await api.request("/captures/cap-1/pages")).json()) as Pages).toEqual({
      links: "read",
      saved: [
        { id: "new", url: "https://acme.example/about", title: "new" },
        { id: "moved", url: "https://acme.example/docs/intro", title: "moved" },
      ],
      candidates: [{ url: "https://acme.example/careers", label: "/careers" }],
    });
  });

  it("says when the links were never read, and 404s for an unknown capture", async () => {
    const { api } = await build();
    expect(await (await api.request("/captures/cap-1/pages")).json()).toEqual({ links: "unread", saved: [], candidates: [] });
    expect((await api.request("/captures/missing/pages")).status).toBe(404);
  });
});

describe("api: finding the pages of an older capture", () => {
  const count = (library: Library, table: string) => (library.db.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

  it("reads the menu of the capture's page, keeps it and answers with the pages to offer", async () => {
    const asked: string[] = [];
    const { api, library } = await build((url) =>
      Effect.sync(() => {
        asked.push(url);
        return [{ href: "https://acme.example/careers", text: "Careers" }];
      }),
    );
    const before = [count(library, "captures"), count(library, "capture_jobs")];

    const response = await api.request("/captures/cap-1/pages", { method: "POST" });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ links: "read", saved: [], candidates: [{ url: "https://acme.example/careers", label: "Careers" }] });
    expect(await (await api.request("/captures/cap-1/pages")).json()).toEqual(body);
    expect(asked).toEqual(["https://acme.example/pricing"]);
    expect([count(library, "captures"), count(library, "capture_jobs")]).toEqual(before);
  });

  it("answers 502 when the menu cannot be read, and keeps the links unread", async () => {
    const { api } = await build(() => Effect.fail(new NavigationFailed({ url: "https://acme.example/pricing", detail: "HTTP 503" })));
    const response = await api.request("/captures/cap-1/pages", { method: "POST" });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "Could not read the site's menu" });
    expect(await (await api.request("/captures/cap-1/pages")).json()).toMatchObject({ links: "unread" });
  });

  it("404s for an unknown capture without visiting anything", async () => {
    let visited = false;
    const { api } = await build(() => Effect.sync(() => ((visited = true), [])));
    expect((await api.request("/captures/missing/pages", { method: "POST" })).status).toBe(404);
    expect(visited).toBe(false);
  });
});

// keeps the unused-import linter honest about the helper used only for its side effect
void writeFileSync;

describe("api with a broken database", () => {
  it("answers 500, as before", async () => {
    const ctx = await build();
    ctx.library.db.run("DROP TABLE search_fts");
    expect((await ctx.api.request("/search?q=anything")).status).toBe(500);
  });
});
