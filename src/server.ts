import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { loadEnv } from "@config/env";
import { createLibrary } from "@infra/composition-root";
import { createApi } from "@infra/http/routes/api";
import type { JobEvent } from "@infra/queue/in-process-queue";
import type { CaptureProgress } from "@core/domain/progress";

const env = loadEnv();
const JOBS_TOPIC = "jobs";

// the queue publishes through the server, which only exists once it is listening
let publish: (event: JobEvent) => void = () => {};
let publishProgress: (jobId: string, progress: CaptureProgress) => void = () => {};
const library = createLibrary(env, {
  onJobEvent: (event) => publish(event),
  onProgress: (jobId, progress) => publishProgress(jobId, progress),
});

const app = new Hono();
app.route("/api", createApi(library));
// the UI is web/, built into public/ (bun run --cwd web build)
app.get("/assets/*", serveStatic({ root: "./public" }));
app.get("/", serveStatic({ path: "./public/index.html" }));

const server = Bun.serve({
  port: env.PORT,
  // a first search waits for the models to load
  idleTimeout: 120,
  fetch(req, srv) {
    if (new URL(req.url).pathname === "/ws") {
      if (srv.upgrade(req)) return undefined;
      return new Response("WebSocket upgrade failed", { status: 400 });
    }
    return app.fetch(req);
  },
  websocket: {
    // clients only listen: captures are requested with POST /api/captures
    open(ws) {
      ws.subscribe(JOBS_TOPIC);
    },
    message() {},
  },
});

publish = (event) => void server.publish(JOBS_TOPIC, JSON.stringify({ type: "job", ...event }));
// a frame is a picture of the page being visited; every other step is a short note
publishProgress = (jobId, progress) =>
  void server.publish(JOBS_TOPIC, JSON.stringify({ type: progress.stage === "frame" ? "frame" : "progress", jobId, ...progress }));

let stopping = false;
const stop = async () => {
  // a second Ctrl+C does not wait
  if (stopping) process.exit(1);
  stopping = true;
  server.stop();
  await library.shutdown();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

console.log(`Design Extractor on http://localhost:${server.port}  (library: ${env.DATA_DIR})`);
