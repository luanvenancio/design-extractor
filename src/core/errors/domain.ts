import { Schema } from "effect";

/** What can go wrong outside the capture itself: the database, stored files, the models and the enrichments made from them. */
const at = { operation: Schema.String, cause: Schema.Unknown };

export class DatabaseError extends Schema.TaggedError<DatabaseError>()("DatabaseError", at) {}
/** A blob or a picture file could not be read or written. */
export class StorageError extends Schema.TaggedError<StorageError>()("StorageError", at) {}
/** One producer could not make its result for one capture. */
export class EnrichmentFailed extends Schema.TaggedError<EnrichmentFailed>()("EnrichmentFailed", { kind: Schema.String, cause: Schema.Unknown }) {}
export class ModelLoadFailed extends Schema.TaggedError<ModelLoadFailed>()("ModelLoadFailed", { cause: Schema.Unknown }) {}
/** That one model did not load; the others still work. */
export class ModelUnavailable extends Schema.TaggedError<ModelUnavailable>()("ModelUnavailable", { model: Schema.String }) {}
export class InferenceFailed extends Schema.TaggedError<InferenceFailed>()("InferenceFailed", {
  task: Schema.String,
  input: Schema.String,
  cause: Schema.Unknown,
}) {}

export type AiError = ModelLoadFailed | ModelUnavailable | InferenceFailed;
