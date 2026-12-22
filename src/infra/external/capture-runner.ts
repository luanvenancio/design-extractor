/**
 * Entry point of the capture runner. Runs under Node (not Bun): Playwright
 * hangs when it is driven from Bun on some platforms, and a browser needs a
 * working driver. The server spawns this file, bundled, and talks to it with
 * one JSON object per line on stdin and stdout.
 */
import { createInterface } from "node:readline";
import { Schema } from "effect";
import type { ILogger } from "@core/domain/ports";
import { DomExtractionFailed, HarvestError, detailOf } from "@core/errors/harvest";
import { PlaywrightHarvesterAdapter } from "./playwright-harvester.adapter";
import type { RunnerRequest, RunnerResponse } from "./capture-protocol";

const workDir = process.env.CAPTURE_WORK_DIR;
if (!workDir) {
  console.error("CAPTURE_WORK_DIR is required");
  process.exit(2);
}

// stdout is the protocol; anything meant for a person goes to stderr
const write = (level: string) => (message: string, context?: object) =>
  console.error(JSON.stringify({ level, message, ...context }));
const logger: ILogger = { info: write("info"), warn: write("warn"), error: write("error"), debug: write("debug") };

const toWire = Schema.encodeSync(HarvestError);

let adapter: PlaywrightHarvesterAdapter | null = null;

const handle = async (request: RunnerRequest): Promise<RunnerResponse> => {
  adapter ??= PlaywrightHarvesterAdapter.init(logger, workDir);
  const captured = await adapter.capture(request.url, (progress) => {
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
      const error = new DomExtractionFailed({ url: request.url, detail: detailOf(cause) });
      process.stdout.write(JSON.stringify({ id: request.id, result: { _tag: "Err", error: toWire(error) } }) + "\n");
    }
  })().finally(() => void inflight.delete(job));
  inflight.add(job);
});

// the server closed our stdin: finish what is running, close the browser, leave
lines.on("close", async () => {
  await Promise.allSettled([...inflight]);
  await adapter?.close();
  process.exit(0);
});
