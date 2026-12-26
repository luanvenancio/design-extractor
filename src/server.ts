import { Effect } from "effect";
import { loadEnv } from "@config/env";
import { startObservability } from "@infra/observability/observability";
import { createLibrary } from "@infra/composition-root";
import { createApiHandler } from "@infra/http/handlers";
import { listensToAll, mayAsk } from "@infra/http/guard";
import { serveStatic } from "@infra/http/static";
import type { JobEvent } from "@infra/queue/in-process-queue";
import type { ModelsStatus } from "@core/domain/models-status";
import type { CaptureProgress } from "@core/domain/progress";

const env = loadEnv();
const JOBS_TOPIC = "jobs";

// the queue publishes through the server, which only exists once it is listening
let publish: (event: JobEvent) => void = () => {};
let publishModels: (status: ModelsStatus) => void = () => {};
let publishProgress: (jobId: string, progress: CaptureProgress) => void = () => {};
const observability = startObservability({ level: env.LOG_LEVEL, endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT, serviceName: "design-extractor" });
const library = createLibrary(env, {
  observability: observability.layer,
  onJobEvent: (event) => publish(event),
  onModels: (status) => publishModels(status),
  onProgress: (jobId, progress) => publishProgress(jobId, progress),
});

const api = createApiHandler(library);

const open = listensToAll(env.HOST);
const server = Bun.serve({
  port: env.PORT,
  hostname: env.HOST,
  // a search right after the start waits for the models to load, though never for them to download
  idleTimeout: 120,
  fetch(req, srv) {
    if (!mayAsk(req.headers, open)) return new Response("Forbidden", { status: 403 });
    const { pathname } = new URL(req.url);
    if (pathname === "/ws") {
      if (srv.upgrade(req)) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }
    return pathname.startsWith("/api/") ? api.handler(req) : serveStatic(pathname);
  },
  websocket: {
    // clients only listen: captures are requested with POST /api/captures
    open(ws) {
      ws.subscribe(JOBS_TOPIC);
    },
    message() {},
  },
});

publishModels = (status) => void server.publish(JOBS_TOPIC, JSON.stringify({ type: "models", ...status }));
publish = (event) => void server.publish(JOBS_TOPIC, JSON.stringify({ type: "job", ...event }));
// a frame is a picture of the page being visited; every other step is a short note
publishProgress = (jobId, progress) =>
  void server.publish(JOBS_TOPIC, JSON.stringify({ type: progress.stage === "frame" ? "frame" : "progress", jobId, ...progress }));

Effect.runFork(library.preparePictures);
Effect.runFork(library.prepareModels);

let stopping = false;
const stop = async () => {
  // a second Ctrl+C does not wait
  if (stopping) process.exit(1);
  stopping = true;
  server.stop();
  await api.dispose();
  await library.shutdown();
  await observability.shutdown();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

Effect.runFork(
  Effect.logInfo(`Design Extractor on http://localhost:${server.port}  (library: ${env.DATA_DIR})`).pipe(Effect.provide(library.observability)),
);
