import { Cause, Effect, Exit, Layer, Metric, Schema } from "effect";
import { HttpRouter, HttpServer, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiBuilder, HttpApiMiddleware } from "effect/http-api";
import { STATUS_FILTERS } from "@core/domain/capture";
import { normalizeUrl, requestedUrl } from "@core/logic/url";
import { httpDuration, httpRequests } from "@core/observability/metrics";
import * as brief from "@app/usecases/capture-brief";
import type { SearchInput } from "@app/usecases/search-library.usecase";
import type { Library } from "@infra/composition-root";
import { cachedCardPicture, cachedPagePicture } from "@infra/image/card-cache";
import { cropBox } from "@infra/image/crop";
import { CARD_WIDTHS, isCardWidth } from "@infra/image/screenshot";
import { indexCapture } from "@infra/search/reprocess";
import { cropSection, findSection, searchSections } from "@infra/search/sections";
import { changeSetPages, createSet, deleteSet, listSets, updateSet } from "@infra/sqlite/sets-repository";
import { saveLinks } from "@infra/sqlite/site-links";
import { captureUrl, deleteCapture, getCaptureDetail, getHistory, getScreenshotAsset, getSearchFacets, getSitePages, getVideoAsset, listCaptures, MAX_VERSIONS, setNote, toCanvasFailure, versionCount } from "@infra/sqlite/library-queries";
import {
  Api, CaptureBody, DEFAULT_RESULT_LIMIT, Limit, MAX_NOTE_LENGTH, MAX_SET_ADDRESSES, MAX_SET_NAME, NoteBody, PageTypeParam, QueueBody, RequestShape,
  SetBody, SetPagesBody, SetPatch, StatusParam,
} from "./contract";

const limitText = () => `This address already has ${MAX_VERSIONS} versions, the most the library keeps. Delete some from its history to capture it again.`;

const IMMUTABLE = "public, max-age=31536000, immutable";

const json = (body: unknown, status = 200) => HttpServerResponse.jsonUnsafe(body, { status });
const problem = (error: string, status: number, more: object = {}) => json({ error, ...more }, status);
const captureNotFound = () => problem("Capture not found", 404);
const noContent = () => HttpServerResponse.empty({ status: 204 });
const bytes = (data: Uint8Array, contentType: string) =>
  HttpServerResponse.uint8Array(data, { contentType, headers: { "cache-control": IMMUTABLE } });

/** The request's JSON body as the contract shapes it, or null. Whatever content type the client named. */
const body = <S extends Schema.ConstraintDecoder<unknown>>(request: HttpServerRequest.HttpServerRequest, schema: S) =>
  request.json.pipe(
    Effect.map((value) => {
      const decoded = Schema.decodeUnknownExit(schema)(value, { onExcessProperty: schema === (QueueBody as unknown) ? "error" : "ignore" });
      return Exit.isSuccess(decoded) ? (decoded.value as S["Type"]) : null;
    }),
    Effect.catch(() => Effect.succeed(null)),
  );


/** The search query, or what is wrong with it, field by field. */
const searchQuery = (query: { q?: string; type?: string; status?: string; limit?: string }): SearchInput | Response400 => {
  const fieldErrors: Record<string, string[]> = {};
  const read = <S extends Schema.ConstraintDecoder<unknown>>(field: string, schema: S, value: string | undefined, expected: string) => {
    if (value === undefined) return undefined;
    const decoded = Schema.decodeUnknownExit(schema)(value);
    if (Exit.isSuccess(decoded)) return decoded.value as S["Type"];
    fieldErrors[field] = [`Expected ${expected}`];
    return undefined;
  };
  const q = query.q?.trim() ?? "";
  const type = read("type", PageTypeParam, query.type, "a page type");
  const status = read("status", StatusParam, query.status, `one of ${STATUS_FILTERS.join(", ")}`);
  const limit = read("limit", Limit, query.limit, "a whole number from 1 to 500") ?? DEFAULT_RESULT_LIMIT;

  if (Object.keys(fieldErrors).length) return { formErrors: [], fieldErrors };
  if (!q && !type && !status) return { formErrors: ["Give a search text or a filter"], fieldErrors };
  return { q, limit, ...(type ? { type } : {}), ...(status ? { status } : {}) };
};
type Response400 = { formErrors: string[]; fieldErrors: Record<string, string[]> };

/** A database or storage error becomes a defect, which the server answers with 500. */
const orFail500 = Effect.orDie;

const captureHandlers = (library: Library) =>
  HttpApiBuilder.group(Api, "captures", (handlers) =>
    handlers
      // everything the canvas lays out, newest first; no pixels. One capture per address (its newest);
      // ?all=1 returns every version, ?ids=a,b only those captures (the older versions a search found).
      .handle("list", ({ query }) =>
        orFail500(
          Effect.gen(function* () {
          const ids = query.ids;
          const captures = yield* listCaptures(library.db, { all: query.all === "1", ids: ids ? ids.split(",").filter(Boolean).slice(0, 500) : undefined });
          const failures = (yield* library.failures.list()).map(toCanvasFailure);
          const data = [...captures, ...(ids ? [] : failures)].sort(
            (a, b) => (b.kind === "capture" ? b.capturedAt : b.attemptedAt) - (a.kind === "capture" ? a.capturedAt : a.attemptedAt),
          );
          const { counts } = yield* library.queue.status;
          return json({ meta: { count: data.length, pending: counts.queued + counts.running }, data });
        }),
        ))
      // links to capture: one job each, so several links at once is one request
      .handleRaw("create", ({ request }) =>
        orFail500(
          Effect.gen(function* () {
          const sent = yield* body(request, CaptureBody);
          if (!sent) return problem("Send { urls: string[] } with 1 to 20 links", 400);

          const urls: string[] = [];
          const rejected: string[] = [];
          for (const raw of sent.urls) {
            const url = requestedUrl(raw);
            if (url) urls.push(url);
            else rejected.push(raw);
          }
          if (!urls.length) return problem("None of those is an http(s) link", 400, { rejected });

          // an address at the safety cap takes no more versions
          const counts = yield* Effect.forEach(urls, (u) => versionCount(library.db, normalizeUrl(u) ?? u));
          const capped = urls.filter((_, i) => counts[i]! >= MAX_VERSIONS);
          const open = urls.filter((u) => !capped.includes(u));
          if (!open.length) return problem(limitText(), 409, { capped, rejected });

          const jobs = yield* library.queue.enqueue(open, sent.set);
          return json({ jobs, rejected, capped }, 202);
        }),
        ))
      .handle("search", ({ query }) =>
        orFail500(
          Effect.gen(function* () {
          const input = searchQuery(query);
          if ("formErrors" in input) return problem("Invalid query", 400, { details: input });
          const started = performance.now();
          const { hits, interpreted } = yield* library.search.search(input).pipe(Effect.withSpan("library.search"));
          return json({ meta: { count: hits.length, time_ms: +(performance.now() - started).toFixed(1), interpreted }, data: hits });
        }),
        ))
      .handle("facets", () => orFail500(Effect.map(getSearchFacets(library.db), (facets) => json(facets))))
      .handle("detail", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const detail = yield* getCaptureDetail(library.db, params.id);
          return detail ? json(detail) : captureNotFound();
        }),
        ))
      // the other pages of its site: those stored, and those its menu links to that could be captured
      .handle("pages", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const waiting = (yield* library.queue.jobs).map((job) => job.url);
          const pages = yield* getSitePages(library.db, params.id, waiting);
          return pages ? json(pages) : captureNotFound();
        }),
        ))
      // "Find pages" for a capture made before links were kept: one visit to read its menu, outside the queue,
      // then the same answer as GET. A page that cannot be read leaves what was known as it was.
      .handle("findPages", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const url = yield* captureUrl(library.db, params.id);
          if (url === null) return captureNotFound();
          const links = yield* Effect.exit(library.findLinks(url));
          if (Exit.isFailure(links)) return problem("Could not read the site's menu", 502);
          yield* saveLinks(library.db, params.id, links.value);
          const waiting = (yield* library.queue.jobs).map((job) => job.url);
          const pages = yield* getSitePages(library.db, params.id, waiting);
          return pages ? json(pages) : captureNotFound();
        }),
        ))
      // every capture of this capture's address, newest first, each with what changed since the one before
      .handle("history", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const history = yield* getHistory(library.db, params.id);
          return history ? json({ ...history, limit: MAX_VERSIONS }) : captureNotFound();
        }),
        ))
      // one version out of the history (the only version is an ordinary delete)
      .handle("remove", ({ params }) =>
        orFail500(
          deleteCapture(library.db, params.id).pipe(Effect.map((found) => (found ? noContent() : captureNotFound()))),
        ))
      // why the site is kept, in the user's words; searchable, and never touched by reprocessing
      .handleRaw("note", ({ params, request }) =>
        orFail500(
          Effect.gen(function* () {
          const sent = yield* body(request, NoteBody);
          const note = sent?.note.trim();
          if (note === undefined || note.length > MAX_NOTE_LENGTH) return problem("Send { note: string } of at most 2000 characters", 400);
          const ids = yield* setNote(library.db, params.id, note);
          if (!ids.length) return captureNotFound();
          for (const id of ids) yield* indexCapture(library.db, id);
          return json({ note });
        }),
        ))
      // the picture a card shows, at one of the zoom widths; made when the capture is saved (the small widths) or on first request, then kept
      .handle("image", ({ params, query }) =>
        orFail500(
          Effect.gen(function* () {
          const width = Number(query.w ?? 240);
          if (!isCardWidth(width)) return problem(`w must be one of ${CARD_WIDTHS.join(", ")}`, 400);
          const asset = yield* getScreenshotAsset(library.db, params.id);
          if (!asset) return captureNotFound();
          const picture = yield* cachedCardPicture(library.blobs, library.derivedDir, asset, width);
          return bytes(new Uint8Array(picture), "image/jpeg");
        }),
        ))
      // the original, or with size=panel the whole page as small as the details panel shows it
      .handle("screenshot", ({ params, query }) =>
        orFail500(
          Effect.gen(function* () {
          const asset = yield* getScreenshotAsset(library.db, params.id);
          if (!asset) return captureNotFound();
          if (query.size === "panel") return bytes(new Uint8Array(yield* cachedPagePicture(library.blobs, library.derivedDir, asset)), "image/jpeg");
          const picture = yield* library.blobs.get(asset);
          return bytes(new Uint8Array(picture), asset.startsWith("png:") ? "image/png" : "image/jpeg");
        }),
        ))
      // the recording of the page being scrolled
      .handle("video", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const asset = yield* getVideoAsset(library.db, params.id);
          if (!asset) return problem("This capture has no recording", 404);
          return bytes(new Uint8Array(yield* library.blobs.get(asset)), "video/webm");
        }),
        ))
      // one of the font files the page's text is set in
      .handle("font", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const detail = yield* getCaptureDetail(library.db, params.id);
          const asset = detail?.look?.fonts?.[Number(params.n)]?.asset;
          if (!asset) return problem("Font not found", 404);
          return bytes(new Uint8Array(yield* library.blobs.get(asset)), "font/woff2");
        }),
        ))
      // the headline, the body text or one of the button styles, as they looked: cut from the screenshot
      .handle("sample", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const detail = yield* getCaptureDetail(library.db, params.id);
          const look = detail?.look;
          const nth = /^button([0-2])$/.exec(params.what);
          const box = params.what === "heading" ? look?.samples.heading : params.what === "body" ? look?.samples.body : nth ? look?.buttons[Number(nth[1])]?.box : null;
          const asset = box && (yield* getScreenshotAsset(library.db, params.id));
          const picture = box && asset ? yield* Effect.promise(() => cropBox(library.blobs.pathFor(asset), box, nth ? 6 : 12)) : null;
          return picture ? bytes(new Uint8Array(picture), "image/png") : problem("Sample not found", 404);
        }),
        ))
      // "more like this": the addresses whose screenshot looks closest to this one's, each as its newest capture (the canvas card;
      // `older` and `matchedId` say when an older version is what matched). Block pages never appear. Empty (not an error) while the capture has no image vector yet.
      .handle("similar", ({ params, query }) =>
        orFail500(
          Effect.gen(function* () {
          const asked = Schema.decodeUnknownExit(Limit)(query.limit);
          const limit = Exit.isSuccess(asked) ? asked.value : 24;
          const started = performance.now();
          const hits = yield* library.search.similar(params.id, limit);
          if (!hits) return captureNotFound();
          return json({
            meta: { count: hits.length, time_ms: +(performance.now() - started).toFixed(1) },
            data: hits.map(({ score, ...h }) => ({ ...h, kind: "capture" as const, score: +score.toFixed(4) })),
          });
        }),
        ))
      // the parts of pages that answer a search, across the newest capture of every address
      .handle("sections", ({ query }) =>
        orFail500(
          Effect.gen(function* () {
          const q = query.q?.trim() ?? "";
          const asked = Schema.decodeUnknownExit(Limit)(query.limit);
          if (!q) return problem("Give a search text", 400);
          const data = yield* searchSections(library.db, q, yield* library.queryVectors(q), Exit.isSuccess(asked) ? asked.value : 24);
          return json({ meta: { count: data.length }, data: data.map((h) => ({ ...h, image: `/api/captures/${h.captureId}/sections/${h.index}` })) });
        }),
        ))
      .handle("section", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const section = /^\d+$/.test(params.n) ? yield* findSection(library.db, params.id, Number(params.n)) : null;
          const asset = section && (yield* getScreenshotAsset(library.db, params.id));
          if (!section || !asset) return problem("Section not found", 404);
          const picture = yield* Effect.promise(() => cropSection(library.blobs.pathFor(asset), section));
          return HttpServerResponse.uint8Array(new Uint8Array(picture), { contentType: "image/jpeg", headers: { "cache-control": "no-cache" } });
        }),
        ))
      // the texts of "Send to AI", made here so the panel and the MCP server say the same thing
      .handle("brief", ({ params, query }) =>
        orFail500(
          Effect.gen(function* () {
          const detail = yield* getCaptureDetail(library.db, params.id);
          if (!detail) return captureNotFound();
          const format = query.format ?? "prompt-build";
          const tokensIn = query.tokens ?? "css";
          const tokenFormat = tokensIn === "tailwind" ? "tailwind" : "css";
          const text =
            format === "prompt-build" || format === "prompt-discuss"
              ? brief.base(detail, format === "prompt-build" ? "build" : "discuss", tokensIn === "none" ? "none" : tokenFormat)
              : format === "design"
                ? brief.designMd(detail, query.withTokens === "1")
                : format === "tokens"
                  ? brief.tokens(detail, tokenFormat)
                  : format === "record"
                    ? brief.record(detail)
                    : null;
          if (text === null) return problem("format must be prompt-build, prompt-discuss, design, tokens or record", 400);
          return HttpServerResponse.text(text, { contentType: format === "record" ? "application/json; charset=utf-8" : "text/plain; charset=utf-8" });
        }),
        ))
      // a new capture of the same address; the stored one is an original and stays
      .handle("recapture", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const detail = yield* getCaptureDetail(library.db, params.id);
          if (!detail) return captureNotFound();
          if ((yield* versionCount(library.db, detail.url)) >= MAX_VERSIONS) return problem(limitText(), 409);
          return json({ jobs: yield* library.queue.enqueue([detail.urlRaw]) }, 202);
        }),
        ))
      // try a failed address again; the failure is replaced by the new attempt's outcome
      .handle("retry", ({ params }) =>
        orFail500(
          Effect.gen(function* () {
          const failure = yield* library.failures.get(params.id);
          if (!failure) return problem("Failure not found", 404);
          yield* library.failures.remove(failure.id);
          return json({ jobs: yield* library.queue.enqueue([failure.urlRaw]) }, 202);
        }),
        ))
      .handle("removeFailure", ({ params }) =>
        orFail500(
          library.failures.remove(params.id).pipe(Effect.map((found) => (found ? noContent() : problem("Failure not found", 404)))),
        )),
  );

const jobHandlers = (library: Library) =>
  HttpApiBuilder.group(Api, "jobs", (handlers) =>
    handlers
      // captures still being made, for a page opened while they run
      .handle("jobs", () => library.queue.jobs.pipe(Effect.map((data) => json({ data }))))
      .handle("cancelQueued", () => library.queue.cancelQueued.pipe(Effect.map((cancelled) => json({ cancelled }))))
      .handle("cancel", ({ params }) =>
        library.queue.cancel(params.id).pipe(Effect.map((found) => (found ? noContent() : problem("Job not found", 404)))),
      )
      .handle("queue", () => library.queue.status.pipe(Effect.map((status) => json(status))))
      .handleRaw("configure", ({ request }) =>
        Effect.gen(function* () {
          const patch = yield* body(request, QueueBody);
          if (!patch) return problem("Send { paused?: boolean, pages?: 1 to 8, perSite?: 1 to 8 }", 400);
          return json(yield* library.queue.configure(patch));
        }),
      ),
  );

const modelHandlers = (library: Library) =>
  HttpApiBuilder.group(Api, "models", (handlers) =>
    handlers
      .handle("app", () => Effect.sync(() => json({ app: "design-extractor", library: library.dir })))
      .handle("modelsStatus", () => Effect.sync(() => json(library.modelsStatus())))
      // answered at once: how the download goes is told over the socket
      .handle("prepareModels", () => Effect.forkDetach(library.prepareModels).pipe(Effect.andThen(Effect.sync(() => json(library.modelsStatus(), 202))))),
  );

const badName = () => problem(`A set's name is 1 to ${MAX_SET_NAME} characters`, 400);
const setNotFound = () => problem("Set not found", 404);
const setName = (raw: string) => {
  const name = raw.trim();
  return name && name.length <= MAX_SET_NAME ? name : null;
};

const setHandlers = (library: Library) =>
  HttpApiBuilder.group(Api, "sets", (handlers) =>
    handlers
      .handle("listSets", () => orFail500(Effect.map(listSets(library.db), (data) => json({ data }))))
      .handleRaw("createSet", ({ request }) =>
        orFail500(
          Effect.gen(function* () {
          const sent = yield* body(request, SetBody);
          if (!sent) return problem("Send { name: string, urls?: string[] } with at most 2000 addresses", 400);
          const name = setName(sent.name);
          if (!name) return badName();
          return json(yield* createSet(library.db, { ...sent, name }), 201);
        }),
        ))
      .handleRaw("updateSet", ({ params, request }) =>
        orFail500(
          Effect.gen(function* () {
          const sent = yield* body(request, SetPatch);
          if (!sent) return problem("Send { name?: string, archived?: boolean }", 400);
          const name = sent.name === undefined ? undefined : setName(sent.name);
          if (name === null) return badName();
          const set = yield* updateSet(library.db, params.id, { name, archived: sent.archived });
          return set ? json(set) : setNotFound();
        }),
        ))
      .handle("deleteSet", ({ params }) =>
        orFail500(deleteSet(library.db, params.id).pipe(Effect.map((found) => (found ? noContent() : setNotFound())))),
      )
      .handleRaw("setPages", ({ params, request }) =>
        orFail500(
          Effect.gen(function* () {
          const sent = yield* body(request, SetPagesBody);
          if (!sent || (sent.add?.length ?? 0) + (sent.remove?.length ?? 0) > MAX_SET_ADDRESSES)
            return problem("Send { add?: string[], remove?: string[] } with at most 2000 addresses", 400);
          const set = yield* changeSetPages(library.db, params.id, sent);
          return set ? json(set) : setNotFound();
        }),
        )),
  );

const requestShape = HttpApiMiddleware.layerSchemaErrorTransform(RequestShape, (error) =>
  Effect.succeed(problem(error.kind === "Query" ? "Invalid query" : "Invalid request", 400)),
);

/**
 * Counts and times every request, and logs the ones that end in a server error.
 * The request's span is the router's own.
 */
const reporting = HttpRouter.middleware(
  (app) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const started = performance.now();
      const measure = (status: number) => {
        const attributes = { method: request.method, status: String(status) };
        return Metric.update(Metric.withAttributes(httpRequests, attributes), 1).pipe(
          Effect.andThen(Metric.update(Metric.withAttributes(httpDuration, attributes), performance.now() - started)),
        );
      };
      return yield* app.pipe(
        Effect.tap((response) => measure(response.status)),
        Effect.tapCause((cause) =>
          Effect.gen(function* () {
            if (Cause.hasInterruptsOnly(cause)) return;
            const [response] = yield* HttpServerError.causeResponse(cause);
            yield* measure(response.status);
            if (response.status >= 500)
              yield* Effect.logError("Request failed", cause).pipe(Effect.annotateLogs({ method: request.method, path: request.url }));
          }),
        ),
      );
    }),
  { global: true },
);

export const createApiHandler = (library: Library): { handler: (req: Request) => Promise<Response>; dispose: () => Promise<void> } => {
  const api = HttpApiBuilder.layer(Api).pipe(
    Layer.provide([captureHandlers(library), jobHandlers(library), setHandlers(library), modelHandlers(library)]),
    Layer.provide(requestShape),
    Layer.provide(HttpServer.layerServices),
  );
  const routes = Layer.mergeAll(api, reporting, library.observability);
  const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
  return { handler: (request) => handler(request), dispose };
};
