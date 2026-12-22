import { randomUUID } from "crypto";
import { mkdirSync } from "fs";
import path from "path";
import { err, ok, type Result } from "@shared/result";
import type { IHarvester, ILogger } from "@core/domain/ports";
import { BrowserInitFailed, HarvestError, RunnerFailed, detailOf } from "@core/errors/harvest";
import { Schema } from "effect";
import type { ProgressSink } from "@core/domain/progress";
import type { RunnerMessage, RunnerRequest, WireCaptureSuccess } from "./capture-protocol";

type Captured = Awaited<ReturnType<IHarvester["capture"]>>;

const RUNNER_ENTRY = path.join(import.meta.dir, "capture-runner.ts");
// Inside node_modules so the bundled runner resolves `playwright` the way Node always does.
const RUNNER_OUT_DIR = path.resolve(import.meta.dir, "../../../node_modules/.cache/design-extractor");
const RUNNER_OUT = path.join(RUNNER_OUT_DIR, "capture-runner.mjs");

export interface SubprocessHarvester extends IHarvester {
  readonly close: () => Promise<void>;
}

const fromWire = (value: WireCaptureSuccess): Result<Extract<Captured, { _tag: "Ok" }>["value"], never> =>
  ok({
    ...value,
    snapshot: { ...value.snapshot, timestamp: new Date(value.snapshot.timestamp) },
  } as Extract<Captured, { _tag: "Ok" }>["value"]);

/**
 * Runs captures in a Node child process (see capture-runner.ts). The child
 * is built from source the first time it is needed, kept alive between
 * captures so the browser stays warm, and started again if it dies.
 */
export const createSubprocessHarvester = (options: { readonly workDir: string; readonly logger: ILogger }): SubprocessHarvester => {
  const { workDir, logger } = options;
  const pending = new Map<string, (result: Captured) => void>();
  const sinks = new Map<string, ProgressSink>();
  const urls = new Map<string, string>();
  let child: ReturnType<typeof Bun.spawn> | null = null;
  let starting: Promise<ReturnType<typeof Bun.spawn> | HarvestError> | null = null;

  const initFailed = (cause: unknown, url = ""): HarvestError => new BrowserInitFailed({ url, detail: detailOf(cause) });

  const failAll = (detail: string) => {
    for (const [id, resolve] of pending) resolve(err(new RunnerFailed({ url: urls.get(id) ?? "", detail })));
    pending.clear();
  };

  const pump = async (stream: ReadableStream<Uint8Array>, onLine: (line: string) => void) => {
    const decoder = new TextDecoder();
    let buffered = "";
    const reader = stream.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffered.indexOf("\n")) >= 0) {
        const line = buffered.slice(0, newline).trim();
        buffered = buffered.slice(newline + 1);
        if (line) onLine(line);
      }
    }
  };

  const start = async (): Promise<ReturnType<typeof Bun.spawn> | HarvestError> => {
    try {
      mkdirSync(workDir, { recursive: true });
      const built = await Bun.build({
        entrypoints: [RUNNER_ENTRY],
        outdir: RUNNER_OUT_DIR,
        naming: "capture-runner.mjs",
        target: "node",
        format: "esm",
        external: ["playwright"],
      });
      if (!built.success) return initFailed(built.logs.map((l) => String(l)).join("\n"));

      const proc = Bun.spawn(["node", RUNNER_OUT], {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, CAPTURE_WORK_DIR: workDir },
      });

      void pump(proc.stdout as ReadableStream<Uint8Array>, (line) => {
        try {
          const message = JSON.parse(line) as RunnerMessage;
          if ("progress" in message) {
            sinks.get(message.id)?.(message.progress);
            return;
          }
          const response = message;
          const resolve = pending.get(response.id);
          if (!resolve) return;
          pending.delete(response.id);
          resolve(
            response.result._tag === "Ok"
              ? fromWire(response.result.value)
              : err(Schema.decodeUnknownSync(HarvestError)(response.result.error)),
          );
        } catch {
          logger.warn("Unreadable line from the capture runner", { line: line.slice(0, 200) });
        }
      });
      void pump(proc.stderr as ReadableStream<Uint8Array>, (line) => logger.info("capture-runner", { line }));
      void proc.exited.then((code) => {
        if (child === proc) child = null;
        starting = null;
        failAll(`The capture runner exited with code ${code}`);
      });

      child = proc;
      return proc;
    } catch (cause) {
      starting = null;
      return initFailed(cause);
    }
  };

  const ensure = async () => {
    if (child) return child;
    starting ??= start();
    const started = await starting;
    if ("_tag" in started) {
      starting = null;
      return started;
    }
    return started;
  };

  return {
    capture: async (url, onProgress) => {
      const proc = await ensure();
      if ("_tag" in proc) return err(proc);

      const request: RunnerRequest = { id: randomUUID(), url };
      urls.set(request.id, url);
      return new Promise<Captured>((resolve) => {
        if (onProgress) sinks.set(request.id, onProgress);
        pending.set(request.id, (result) => {
          sinks.delete(request.id);
          urls.delete(request.id);
          resolve(result);
        });
        try {
          (proc.stdin as { write: (s: string) => unknown; flush?: () => unknown }).write(JSON.stringify(request) + "\n");
          (proc.stdin as { flush?: () => unknown }).flush?.();
        } catch (cause) {
          pending.delete(request.id);
          resolve(err(initFailed(cause, url)));
        }
      });
    },
    close: async () => {
      const proc = child;
      if (!proc) return;
      child = null;
      try {
        (proc.stdin as { end?: () => unknown }).end?.();
        await Promise.race([proc.exited, Bun.sleep(5_000)]);
      } finally {
        proc.kill();
      }
    },
  };
};
