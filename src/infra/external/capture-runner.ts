/**
 * Entry point of the capture runner. Runs under Node (not Bun): Playwright
 * hangs when it is driven from Bun on some platforms, and a browser needs a
 * working driver. The server spawns this file, bundled, and talks to it with
 * one JSON object per line on stdin and stdout.
 */
import { createInterface } from "node:readline";
import { Effect, Fiber, Schema, Tracer } from "effect";
import { DomExtractionFailed, HarvestError, detailOf } from "@core/errors/harvest";
import { PlaywrightHarvesterAdapter } from "./playwright-harvester.adapter";
import { RunnerRequest } from "./capture-protocol";
import { startObservability, type Level } from "@infra/observability/observability";

// stdout is the protocol; anything meant for a person goes to stderr
// traces only: its log lines reach the viewer through the server, which reads them from stderr
const { layer, shutdown } = startObservability({
  stderr: true,
  level: (process.env.LOG_LEVEL as Level | undefined) ?? "info",
  endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
  serviceName: "design-extractor-capture-runner",
  signals: "traces",
});
const fork = <A, E>(effect: Effect.Effect<A, E>) => Effect.runFork(Effect.provide(effect, layer));

const workDir = process.env.CAPTURE_WORK_DIR;
if (!workDir) {
  await Effect.runPromise(Effect.provide(Effect.logError("CAPTURE_WORK_DIR is required"), layer));
  process.exit(2);
}

const toWire = Schema.encodeSync(HarvestError);
const readRequest = Schema.decodeUnknownSync(Schema.fromJsonString(RunnerRequest));
const send = (message: object) => process.stdout.write(JSON.stringify(message) + "\n");

const adapter = PlaywrightHarvesterAdapter.init((effect) => void fork(effect), workDir);
/** Captures and links visits in progress, so a cancel can reach them and closing can wait for them. */
const running = new Map<string, Fiber.Fiber<void>>();

const work = (type: "capture" | "links", id: string, url: string): Effect.Effect<object, HarvestError> =>
  type === "links"
    ? adapter.links(url).pipe(Effect.map((links) => ({ links })))
    : adapter.capture(url, (progress) => send({ id, progress })).pipe(
        Effect.map(({ snapshot, paths, diagnostics }) => ({ snapshot: { ...snapshot, timestamp: snapshot.timestamp.toISOString() }, paths, diagnostics })),
      );

const handle = (type: "capture" | "links", id: string, url: string) =>
  work(type, id, url).pipe(
    Effect.map((value) => send({ id, result: { _tag: "Ok", value } })),
    Effect.catch((error) => Effect.sync(() => send({ id, result: { _tag: "Err", error: toWire(error) } }))),
    // a bug rather than a failed page: still answered, so the server is not left waiting
    Effect.catchDefect((cause) =>
      Effect.sync(() => send({ id, result: { _tag: "Err", error: toWire(new DomExtractionFailed({ url, detail: detailOf(cause) })) } })),
    ),
    Effect.asVoid,
  );

// Ctrl+C reaches this process too. The server decides when to stop: it cancels, then closes stdin.
process.on("SIGINT", () => {});

const lines = createInterface({ input: process.stdin });

lines.on("line", (line) => {
  if (!line.trim()) return;
  let request: RunnerRequest;
  try {
    request = readRequest(line);
  } catch {
    fork(Effect.logError("Unreadable request").pipe(Effect.annotateLogs({ line: line.slice(0, 200) })));
    return;
  }
  if (request.type === "cancel") {
    const fiber = running.get(request.id);
    // interrupting closes the capture's browser context; nothing is sent back
    if (fiber) Effect.runFork(Fiber.interrupt(fiber));
    return;
  }
  const { type, id, url, trace } = request;
  const job = handle(type, id, url).pipe(Effect.annotateLogs({ url }));
  const fiber = fork(trace ? job.pipe(Effect.withParentSpan(Tracer.externalSpan(trace))) : job);
  running.set(id, fiber);
  fiber.addObserver(() => void running.delete(id));
});

// the server closed our stdin: finish what is running, close the browser, leave
lines.on("close", async () => {
  await Effect.runPromise(Fiber.awaitAll([...running.values()]));
  await adapter.close();
  await shutdown();
  process.exit(0);
});
