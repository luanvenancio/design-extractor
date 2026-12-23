import { describe, expect, it } from "bun:test";
import { Effect, Logger, Metric } from "effect";
import { startObservability } from "./observability";

/** A stand-in for the viewer that notes what it is sent. */
const receiver = () => {
  const paths: string[] = [];
  const server = Bun.serve({ port: 0, fetch: (request) => (paths.push(new URL(request.url).pathname), new Response()) });
  return { paths, endpoint: `http://localhost:${server.port}`, stop: () => server.stop(true) };
};

const work = Effect.logInfo("hello").pipe(Effect.andThen(Metric.update(Metric.counter("export_test_total"), 1)), Effect.withSpan("export.test"));

const run = async (signals: "all" | "traces") => {
  const viewer = receiver();
  const observability = startObservability({ endpoint: viewer.endpoint, serviceName: "test", signals, logger: Logger.make(() => {}) });
  // twice, as the server does: both must reach the same exporters
  await Effect.runPromise(work.pipe(Effect.provide(observability.layer)));
  await Effect.runPromise(work.pipe(Effect.provide(observability.layer)));
  await observability.shutdown();
  viewer.stop();
  return viewer.paths.sort();
};

describe("OTLP export", () => {
  it("sends what is still waiting on shutdown, once for each signal", async () => {
    expect(await run("all")).toEqual(["/v1/logs", "/v1/metrics", "/v1/traces"]);
  });

  it("sends only traces for the capture runner", async () => {
    expect(await run("traces")).toEqual(["/v1/traces"]);
  });
});
