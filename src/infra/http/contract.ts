/**
 * The API as data: every endpoint, what it takes and what bounds it. No server code here,
 * so a client can import it. Request parts that answer with their own error text are
 * declared here and decoded by the handlers.
 */
import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiMiddleware } from "effect/http-api";
import { PAGE_TYPES, STATUS_FILTERS } from "@core/domain/capture";

export const MAX_LINKS_PER_REQUEST = 20;
export const DEFAULT_RESULT_LIMIT = 100;
export const MAX_RESULT_LIMIT = 500;

/** A count of results, as it comes in a query string. */
export const Limit = Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: MAX_RESULT_LIMIT }));
export const PageTypeParam = Schema.Literals(PAGE_TYPES);
export const StatusParam = Schema.Literals(STATUS_FILTERS);

export const CaptureBody = Schema.Struct({
  urls: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_LINKS_PER_REQUEST)),
  /** The set each saved page joins. */
  set: Schema.optionalKey(Schema.String),
});

const Limit1to8 = Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 8 }));
/** How an import is controlled while it runs. */
export const QueueBody = Schema.Struct({
  paused: Schema.optionalKey(Schema.Boolean),
  pages: Schema.optionalKey(Limit1to8),
  perSite: Schema.optionalKey(Limit1to8),
});

/** Trimmed by the handler before the length is checked. */
export const NoteBody = Schema.Struct({ note: Schema.String });
export const MAX_NOTE_LENGTH = 2000;

/** Names are trimmed by the handler before their length is checked. */
export const MAX_SET_NAME = 120;
export const MAX_SET_ADDRESSES = 2000;
const Addresses = Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_SET_ADDRESSES));
/** `id` and `createdAt` are given to bring a deleted set back, or to name one before the answer arrives. */
export const SetBody = Schema.Struct({
  name: Schema.String,
  urls: Schema.optionalKey(Addresses),
  id: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64))),
  createdAt: Schema.optionalKey(Schema.Number),
});
export const SetPatch = Schema.Struct({ name: Schema.optionalKey(Schema.String), archived: Schema.optionalKey(Schema.Boolean) });
/** Changes, never the whole list, so a second open tab cannot overwrite them. */
export const SetPagesBody = Schema.Struct({ add: Schema.optionalKey(Addresses), remove: Schema.optionalKey(Addresses) });

/** A request whose shape the router itself cannot read (a repeated query key, say). */
export class RequestShape extends HttpApiMiddleware.Service<RequestShape>()("design-extractor/RequestShape", {
  error: HttpApiError.BadRequest,
}) {}

const id = { id: Schema.String };
const optional = Schema.optionalKey(Schema.String);
const out = Schema.Unknown;

class Captures extends HttpApiGroup.make("captures")
  .add(
    HttpApiEndpoint.get("list", "/captures", { query: { all: optional, ids: optional }, success: out }),
    HttpApiEndpoint.post("create", "/captures", { payload: CaptureBody, success: out }),
    HttpApiEndpoint.get("search", "/search", { query: { q: optional, type: optional, status: optional, limit: optional }, success: out }),
    HttpApiEndpoint.get("facets", "/facets", { success: out }),
    HttpApiEndpoint.get("sections", "/sections", { query: { q: optional, limit: optional }, success: out }),
    HttpApiEndpoint.get("section", "/captures/:id/sections/:n", { params: { ...id, n: Schema.String }, success: out }),
    HttpApiEndpoint.get("detail", "/captures/:id", { params: id, success: out }),
    HttpApiEndpoint.get("pages", "/captures/:id/pages", { params: id, success: out }),
    HttpApiEndpoint.post("findPages", "/captures/:id/pages", { params: id, success: out }),
    HttpApiEndpoint.get("history", "/captures/:id/history", { params: id, success: out }),
    HttpApiEndpoint.delete("remove", "/captures/:id", { params: id, success: out }),
    HttpApiEndpoint.put("note", "/captures/:id/note", { params: id, payload: NoteBody, success: out }),
    HttpApiEndpoint.get("image", "/captures/:id/image", { params: id, query: { w: optional }, success: out }),
    HttpApiEndpoint.get("screenshot", "/captures/:id/screenshot", { params: id, query: { size: optional }, success: out }),
    HttpApiEndpoint.get("video", "/captures/:id/video", { params: id, success: out }),
    HttpApiEndpoint.get("font", "/captures/:id/font/:n", { params: { ...id, n: Schema.String }, success: out }),
    HttpApiEndpoint.get("sample", "/captures/:id/sample/:what", { params: { ...id, what: Schema.String }, success: out }),
    HttpApiEndpoint.get("similar", "/captures/:id/similar", { params: id, query: { limit: optional }, success: out }),
    HttpApiEndpoint.get("brief", "/captures/:id/brief", { params: id, query: { format: optional, tokens: optional, withTokens: optional }, success: out }),
    HttpApiEndpoint.post("recapture", "/captures/:id/recapture", { params: id, success: out }),
    HttpApiEndpoint.post("retry", "/failures/:id/retry", { params: id, success: out }),
    HttpApiEndpoint.delete("removeFailure", "/failures/:id", { params: id, success: out }),
  )
  .middleware(RequestShape) {}

class Jobs extends HttpApiGroup.make("jobs")
  .add(
    HttpApiEndpoint.get("jobs", "/jobs", { success: out }),
    HttpApiEndpoint.delete("cancelQueued", "/jobs", { success: out }),
    HttpApiEndpoint.delete("cancel", "/jobs/:id", { params: id, success: out }),
    HttpApiEndpoint.get("queue", "/queue", { success: out }),
    HttpApiEndpoint.patch("configure", "/queue", { payload: QueueBody, success: out }),
  )
  .middleware(RequestShape) {}

class Sets extends HttpApiGroup.make("sets")
  .add(
    HttpApiEndpoint.get("listSets", "/sets", { success: out }),
    HttpApiEndpoint.post("createSet", "/sets", { payload: SetBody, success: out }),
    HttpApiEndpoint.patch("updateSet", "/sets/:id", { params: id, payload: SetPatch, success: out }),
    HttpApiEndpoint.delete("deleteSet", "/sets/:id", { params: id, success: out }),
    HttpApiEndpoint.put("setPages", "/sets/:id/pages", { params: id, payload: SetPagesBody, success: out }),
  )
  .middleware(RequestShape) {}

class Models extends HttpApiGroup.make("models")
  .add(
    HttpApiEndpoint.get("app", "/app", { success: out }),
    HttpApiEndpoint.get("modelsStatus", "/models", { success: out }),
    // asks again for a download that stopped
    HttpApiEndpoint.post("prepareModels", "/models", { success: out }),
  )
  .middleware(RequestShape) {}

export class Api extends HttpApi.make("design-extractor").add(Captures, Jobs, Sets, Models).prefix("/api") {}
