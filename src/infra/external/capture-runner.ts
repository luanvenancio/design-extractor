/**
 * Entry point of the capture runner. Runs under Node (not Bun): Playwright
 * hangs when it is driven from Bun on some platforms, and a browser needs a
 * working driver. The server spawns this file, bundled, and talks to it with
 * one JSON object per line on stdin and stdout.
 */
import { createInterface } from "node:readline";
import type { ILogger } from "@core/domain/ports";
import { PlaywrightHarvesterAdapter } from "./playwright-harvester.adapter";
import type { RunnerRequest, RunnerResponse, WireHarvestError } from "./capture-protocol";

const workDir = process.env.CAPTURE_WORK_DIR;
if (!workDir) {
  console.error("CAPTURE_WORK_DIR is required");
  process.exit(2);
}

// stdout is the protocol; anything meant for a person goes to stderr
const write = (level: string) => (message: string, context?: object) =>
  console.error(JSON.stringify({ level, message, ...context }));
const logger: ILogger = { info: write("info"), warn: write("warn"), error: write("error"), debug: write("debug") };

const asText = (cause: unknown): string | undefined =>
  cause === undefined ? undefined : cause instanceof Error ? cause.message : String(cause);

const toWire = (error: Record<string, unknown>): WireHarvestError => {
  const { cause, ...rest } = error;
  const text = asText(cause);
  return { ...rest, ...(text === undefined ? {} : { cause: text }) } as WireHarvestError;
};

let adapter: ReturnType<typeof PlaywrightHarvesterAdapter.init> | null = null;

const handle = async (request: RunnerRequest): Promise<RunnerResponse> => {
  adapter ??= PlaywrightHarvesterAdapter.init(logger, workDir);
  const started = await adapter;
  if (started._tag === "Err") {
    adapter = null; // try to start the browser again on the next request
    return { id: request.id, result: { _tag: "Err", error: toWire(started.error) } };
  }
  const captured = await started.value.capture(request.url, (progress) => {
    process.stdout.write(JSON.stringify({ id: request.id, progress }) + "\n");
  });
  if (captured._tag === "Err") return { id: request.id, result: { _tag: "Err", error: toWire(captured.error) } };

  const { snapshot, paths, diagnostics } = captured.value;
  return {
    id: request.id,
    result: {
      _tag: "Ok",
      value: { snapshot: { ...snapshot, timestamp: snapshot.timestamp.toISOString() }, paths, diagnostics },
    },
  };
};

const lines = createInterface({ input: process.stdin });
const inflight = new Set<Promise<void>>();

lines.on("line", (line) => {
  if (!line.trim()) return;
  const job = (async () => {
    let request: RunnerRequest;
    try {
      request = JSON.parse(line) as RunnerRequest;
    } catch {
      logger.error("Unreadable request", { line: line.slice(0, 200) });
      return;
    }
    try {
      process.stdout.write(JSON.stringify(await handle(request)) + "\n");
    } catch (cause) {
      const error = { type: "DomExtractionFailed", url: request.url, snapshotId: "", cause } as Record<string, unknown>;
      process.stdout.write(JSON.stringify({ id: request.id, result: { _tag: "Err", error: toWire(error) } }) + "\n");
    }
  })().finally(() => void inflight.delete(job));
  inflight.add(job);
});

// the server closed our stdin: finish what is running, close the browser, leave
lines.on("close", async () => {
  await Promise.allSettled([...inflight]);
  if (adapter) {
    const started = await adapter;
    if (started._tag === "Ok") await started.value.close();
  }
  process.exit(0);
});
