# Effect logging, spans and metrics, plus the pending rebuild commits

## Observability
- All server and capture runner logging goes through Effect, one JSON object per line. `ILogger` and pino are gone.
- Fixes: a job that could not be recorded was silent; a crashed request logged nothing; errors printed as `{}`; capture runner errors were logged as `info`.
- Spans for capture job, visit, attempt, compare, save, model work and search. The trace id is passed to the capture runner.
- Metrics for jobs, failures, attempts, queue size, runner, models and HTTP. Nothing is exported yet.

`master` was merged in, and the services added by the Effect refactor were moved to Effect logging.

## Also in this branch
- Add many links at once, custom scroll areas and a dev-only queue variant harness (includes `web/`).
- Design and plan documents for several pages per site.

## Checks
Typecheck passes, 166 tests pass, and a real capture and search were run against a temporary library.
