import { Effect } from "effect";
import { Hono } from "hono";
import { z } from "zod";
import { PAGE_TYPES } from "@core/domain/capture";
import { normalizeUrl, requestedUrl } from "@core/logic/url";
import { MIN_SIMILAR_SCORE, STATUS_FILTERS } from "@app/usecases/search-library.usecase";
import { similarAddresses } from "@infra/search/hybrid-search";
import type { Library } from "@infra/composition-root";
import { cachedCardPicture } from "@infra/image/card-cache";
import { CARD_WIDTHS, isCardWidth } from "@infra/image/screenshot";
import { indexCapture } from "@infra/search/reprocess";
import * as brief from "@app/usecases/capture-brief";
import { deleteCapture, getCaptureDetail, getHistory, getScreenshotAsset, listCaptures, MAX_VERSIONS, setNote, toCanvasFailure, versionCount } from "@infra/sqlite/library-queries";

const MAX_LINKS_PER_REQUEST = 20;
const DEFAULT_RESULT_LIMIT = 100;
const MAX_RESULT_LIMIT = 500;

const SearchQuery = z
  .object({
    q: z.string().trim().default(""),
    type: z.enum(PAGE_TYPES).optional(),
    status: z.enum(STATUS_FILTERS).optional(),
    limit: z.coerce.number().int().min(1).max(MAX_RESULT_LIMIT).default(DEFAULT_RESULT_LIMIT),
  })
  .refine((v) => v.q || v.type || v.status, { message: "Give a search text or a filter" });

const CaptureBody = z.object({
  urls: z.array(z.string()).min(1).max(MAX_LINKS_PER_REQUEST),
});

/** How an import is controlled while it runs. */
const QueueBody = z
  .object({ paused: z.boolean(), pages: z.number().int().min(1).max(8), perSite: z.number().int().min(1).max(8) })
  .partial()
  .strict();

const NoteBody = z.object({ note: z.string().trim().max(2000) });

const limitText = () => `This address already has ${MAX_VERSIONS} versions, the most the library keeps. Delete some from its history to capture it again.`;

const IMMUTABLE = "public, max-age=31536000, immutable";

export const createApi = (library: Library): Hono => {
  const api = new Hono();

  // everything the canvas lays out, newest first; no pixels. One capture per address (its newest);
  // ?all=1 returns every version, ?ids=a,b only those captures (the older versions a search found).
  api.get("/captures", async (c) => {
    const ids = c.req.query("ids");
    const captures = listCaptures(library.db, { all: c.req.query("all") === "1", ids: ids ? ids.split(",").filter(Boolean).slice(0, 500) : undefined });
    const failures = library.failures.list().map(toCanvasFailure);
    const data = [...captures, ...(ids ? [] : failures)].sort(
      (a, b) => (b.kind === "capture" ? b.capturedAt : b.attemptedAt) - (a.kind === "capture" ? a.capturedAt : a.attemptedAt),
    );
    const { counts } = await Effect.runPromise(library.queue.status);
    return c.json({ meta: { count: data.length, pending: counts.queued + counts.running }, data });
  });

  // captures still being made, for a page opened while they run
  api.get("/jobs", async (c) => c.json({ data: await Effect.runPromise(library.queue.jobs) }));

  api.get("/queue", async (c) => c.json(await Effect.runPromise(library.queue.status)));

  api.patch("/queue", async (c) => {
    const body = QueueBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Send { paused?: boolean, pages?: 1 to 8, perSite?: 1 to 8 }" }, 400);
    const { paused, pages, perSite } = body.data;
    const patch = { ...(paused === undefined ? {} : { paused }), ...(pages === undefined ? {} : { pages }), ...(perSite === undefined ? {} : { perSite }) };
    return c.json(await Effect.runPromise(library.queue.configure(patch)));
  });

  api.delete("/jobs/:id", async (c) =>
    (await Effect.runPromise(library.queue.cancel(c.req.param("id")))) ? c.body(null, 204) : c.json({ error: "Job not found" }, 404),
  );

  api.delete("/jobs", async (c) => c.json({ cancelled: await Effect.runPromise(library.queue.cancelQueued) }));

  api.get("/captures/:id", (c) => {
    const detail = getCaptureDetail(library.db, c.req.param("id"));
    return detail ? c.json(detail) : c.json({ error: "Capture not found" }, 404);
  });

  // every capture of this capture's address, newest first, each with what changed since the one before
  api.get("/captures/:id/history", (c) => {
    const history = getHistory(library.db, c.req.param("id"));
    return history ? c.json({ ...history, limit: MAX_VERSIONS }) : c.json({ error: "Capture not found" }, 404);
  });

  // one version out of the history (the only version is an ordinary delete)
  api.delete("/captures/:id", (c) =>
    deleteCapture(library.db, c.req.param("id")) ? c.body(null, 204) : c.json({ error: "Capture not found" }, 404),
  );

  // why the site is kept, in the user's words; searchable, and never touched by reprocessing
  api.put("/captures/:id/note", async (c) => {
    const body = NoteBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Send { note: string } of at most 2000 characters" }, 400);
    const ids = setNote(library.db, c.req.param("id"), body.data.note);
    if (!ids.length) return c.json({ error: "Capture not found" }, 404);
    for (const id of ids) indexCapture(library.db, id);
    return c.json({ note: body.data.note });
  });

  // the picture a card shows, at one of the zoom widths; made when the capture is saved (the small widths) or on first request, then kept
  api.get("/captures/:id/image", async (c) => {
    const width = Number(c.req.query("w") ?? 240);
    if (!isCardWidth(width)) return c.json({ error: `w must be one of ${CARD_WIDTHS.join(", ")}` }, 400);
    const asset = getScreenshotAsset(library.db, c.req.param("id"));
    if (!asset) return c.json({ error: "Capture not found" }, 404);

    const bytes = await cachedCardPicture(library.blobs, library.derivedDir, asset, width);
    return new Response(new Uint8Array(bytes), { headers: { "content-type": "image/jpeg", "cache-control": IMMUTABLE } });
  });

  api.get("/captures/:id/screenshot", async (c) => {
    const asset = getScreenshotAsset(library.db, c.req.param("id"));
    if (!asset) return c.json({ error: "Capture not found" }, 404);
    const bytes = await library.blobs.get(asset);
    const type = asset.startsWith("png:") ? "image/png" : "image/jpeg";
    return new Response(new Uint8Array(bytes), { headers: { "content-type": type, "cache-control": IMMUTABLE } });
  });

  // "more like this": the addresses whose screenshot looks closest to this one's, each as its newest capture (the canvas card;
  // `older` and `matchedId` say when an older version is what matched). Block pages never appear. Empty (not an error) while the capture has no image vector yet.
  api.get("/captures/:id/similar", (c) => {
    const id = c.req.param("id");
    if (!library.db.query("SELECT 1 FROM captures WHERE id = ?").get(id)) return c.json({ error: "Capture not found" }, 404);
    const limit = z.coerce.number().int().min(1).max(MAX_RESULT_LIMIT).catch(24).parse(c.req.query("limit"));

    const started = performance.now();
    const hits = similarAddresses(library.db, id, { limit, floor: MIN_SIMILAR_SCORE });
    return c.json({
      meta: { count: hits.length, time_ms: +(performance.now() - started).toFixed(1) },
      data: hits.map(({ score, ...h }) => ({ ...h, kind: "capture" as const, score: +score.toFixed(4) })),
    });
  });

  api.get("/search", async (c) => {
    const parsed = SearchQuery.safeParse(c.req.query());
    if (!parsed.success) return c.json({ error: "Invalid query", details: parsed.error.flatten() }, 400);

    const started = performance.now();
    const { hits, interpreted } = await library.search(parsed.data);
    return c.json({
      meta: { count: hits.length, time_ms: +(performance.now() - started).toFixed(1), interpreted },
      data: hits,
    });
  });

  // links to capture: one job each, so several links at once is one request
  api.post("/captures", async (c) => {
    const body = CaptureBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Send { urls: string[] } with 1 to 20 links" }, 400);

    const urls: string[] = [];
    const rejected: string[] = [];
    for (const raw of body.data.urls) {
      const url = requestedUrl(raw);
      if (url) urls.push(url);
      else rejected.push(raw);
    }
    if (!urls.length) return c.json({ error: "None of those is an http(s) link", rejected }, 400);

    // an address at the safety cap takes no more versions
    const capped = urls.filter((u) => versionCount(library.db, normalizeUrl(u) ?? u) >= MAX_VERSIONS);
    const open = urls.filter((u) => !capped.includes(u));
    if (!open.length) return c.json({ error: limitText(), capped, rejected }, 409);

    const jobs = await Effect.runPromise(library.queue.enqueue(open));
    return c.json({ jobs, rejected, capped }, 202);
  });

  // the texts of "Send to AI", made here so the panel and the MCP server say the same thing
  api.get("/captures/:id/brief", (c) => {
    const detail = getCaptureDetail(library.db, c.req.param("id"));
    if (!detail) return c.json({ error: "Capture not found" }, 404);
    const format = c.req.query("format") ?? "prompt-build";
    const tokensIn = c.req.query("tokens") ?? "css";
    const tokenFormat = tokensIn === "tailwind" ? "tailwind" : "css";
    const text =
      format === "prompt-build" || format === "prompt-discuss"
        ? brief.base(detail, format === "prompt-build" ? "build" : "discuss", tokensIn === "none" ? "none" : tokenFormat)
        : format === "design"
          ? brief.designMd(detail, c.req.query("withTokens") === "1")
          : format === "tokens"
            ? brief.tokens(detail, tokenFormat)
            : format === "record"
              ? brief.record(detail)
              : null;
    if (text === null) return c.json({ error: "format must be prompt-build, prompt-discuss, design, tokens or record" }, 400);
    return c.text(text, 200, { "content-type": format === "record" ? "application/json; charset=utf-8" : "text/plain; charset=utf-8" });
  });

  // a new capture of the same address; the stored one is an original and stays
  api.post("/captures/:id/recapture", async (c) => {
    const detail = getCaptureDetail(library.db, c.req.param("id"));
    if (!detail) return c.json({ error: "Capture not found" }, 404);
    if (versionCount(library.db, detail.url) >= MAX_VERSIONS) return c.json({ error: limitText() }, 409);
    return c.json({ jobs: await Effect.runPromise(library.queue.enqueue([detail.urlRaw])) }, 202);
  });

  // try a failed address again; the failure is replaced by the new attempt's outcome
  api.post("/failures/:id/retry", async (c) => {
    const failure = library.failures.get(c.req.param("id"));
    if (!failure) return c.json({ error: "Failure not found" }, 404);
    library.failures.remove(failure.id);
    return c.json({ jobs: await Effect.runPromise(library.queue.enqueue([failure.urlRaw])) }, 202);
  });

  api.delete("/failures/:id", (c) =>
    library.failures.remove(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "Failure not found" }, 404),
  );

  return api;
};
