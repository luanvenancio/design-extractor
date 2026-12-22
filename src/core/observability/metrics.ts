/**
 * Every metric the app records, in one place. They live in Effect's in-memory
 * registry; an exporter (see infra/observability) reads them from there.
 * Attributes stay low-cardinality: never a url or an id.
 */
import { Metric } from "effect";

const DURATION_MS = [50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000, 20_000, 40_000, 80_000, 160_000];

const counter = (name: string, description: string) => Metric.counter(name, { description, incremental: true });
const duration = (name: string, description: string) => Metric.histogram(name, { description, boundaries: DURATION_MS });

/** `outcome`: capture, failure, unchanged, cancelled, requeued, crashed. */
export const captureJobs = counter("capture_jobs_total", "Capture jobs finished, by outcome");
export const captureJobDuration = duration("capture_job_duration_ms", "A job from start to outcome");
/** `error`: the failure's tag. */
export const captureFailures = counter("capture_failures_total", "Captures stored as failures, by error");
export const captureAttempts = counter("capture_attempts_total", "Page visits, retries of successful captures included");
export const queueRunning = Metric.gauge("capture_queue_running", { description: "Jobs running now" });
export const queueQueued = Metric.gauge("capture_queue_queued", { description: "Jobs waiting" });
export const runnerStarts = counter("capture_runner_starts_total", "Capture runner processes started");
export const runnerLost = counter("capture_runner_lost_total", "Capture runners discarded while captures were waiting");
/** `kind`: the enrichment; `result`: ok or error. */
export const modelEnrichments = counter("model_enrichments_total", "Model results computed");
export const modelEnrichmentDuration = duration("model_enrichment_duration_ms", "One model result");
/** `method`, `status`. */
export const httpRequests = counter("http_requests_total", "API requests");
export const httpDuration = duration("http_request_duration_ms", "API request time");
