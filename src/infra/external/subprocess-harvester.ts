import { randomUUID } from "crypto";
import { mkdirSync } from "fs";
import path from "path";
import { Cause, Context, Deferred, Effect, Exit, Fiber, Metric, Option, Queue, Schema, Scope, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { Captured, IHarvester } from "@core/domain/ports";
import type { PageLink } from "@core/domain/types";
import type { CaptureProgress, ProgressSink } from "@core/domain/progress";
import { BrowserInitFailed, RunnerFailed, detailOf, type HarvestError } from "@core/errors/harvest";
import { captureAttempts, runnerLost, runnerStarts } from "@core/observability/metrics";
import { relayLog } from "@infra/observability/relay";
import { RunnerMessage, type RunnerRequest, type WireCaptureSuccess, type WireLinksSuccess } from "./capture-protocol";

const RUNNER_ENTRY = path.join(import.meta.dir, "capture-runner.ts");
// Inside node_modules so the bundled runner resolves `playwright` the way Node always does.
const RUNNER_OUT_DIR = path.resolve(import.meta.dir, "../../../node_modules/.cache/design-extractor");
const RUNNER_OUT = path.join(RUNNER_OUT_DIR, "capture-runner.mjs");

/** One try, the runner's own three attempts included. */
const DEADLINE_MS = 210_000;
/**
 * A links visit is answered while the browser waits on the request, so it must end well inside
 * the server's 120 s idle timeout. The runner gives up on its own after 30 s; this is for a runner that hangs.
 */
const LINKS_DEADLINE_MS = 45_000;
const RUNNER_TRIES = 3;
const CLOSE_WAIT = "5 seconds";

interface Waiting {
  readonly url: string;
  /** The Ok value as it came; the asker turns it into what it asked for. */
  readonly done: Deferred.Deferred<unknown, HarvestError>;
  readonly sink: ProgressSink | undefined;
}

interface Runner {
  readonly scope: Scope.Closeable;
  readonly input: Queue.Queue<Uint8Array, Cause.Done>;
  readonly waiting: Map<string, Waiting>;
  exited: Effect.Effect<unknown>;
  dead: boolean;
}

export interface SubprocessHarvesterOptions {
  readonly workDir: string;
  /** For tests; by default the runner is built and run with Node. */
  readonly command?: readonly [string, ...string[]];
  readonly deadlineMs?: number;
  readonly linksDeadlineMs?: number;
}

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(RunnerMessage));
const encoder = new TextEncoder();

const send = (runner: Runner, request: RunnerRequest) =>
  void Queue.offerUnsafe(runner.input, encoder.encode(JSON.stringify(request) + "\n"));

const fromWire = (value: WireCaptureSuccess): Captured => ({
  ...value,
  snapshot: { ...value.snapshot, timestamp: new Date(value.snapshot.timestamp) },
});

/**
 * Runs captures in a Node child process (see capture-runner.ts). The child is
 * built from source the first time it is needed and kept alive between captures
 * so the browser stays warm. A runner that exits or stops answering is replaced;
 * a capture that was in it is tried again in a runner of its own, so the page
 * that breaks runners cannot take the others down a second time.
 */
export const makeSubprocessHarvester = (
  options: SubprocessHarvesterOptions,
): Effect.Effect<IHarvester, never, Scope.Scope | ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const { workDir } = options;
    const deadlineMs = options.deadlineMs ?? DEADLINE_MS;
    const linksDeadlineMs = options.linksDeadlineMs ?? LINKS_DEADLINE_MS;
    /** Runner failures that were a request running out of time, not a runner lost. */
    const timeouts = new WeakSet<HarvestError>();
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    // a runner outlives the job that started it, so what watches it logs with these, not with that job's fields and span
    const own = yield* Effect.context<never>();
    // Holds every runner. Forked before the finalizer below is added: finalizers run newest first,
    // so runners are asked to leave before this scope kills what is left.
    const home = yield* Scope.fork(yield* Effect.scope);
    const starting = yield* Semaphore.make(1);
    const live = new Set<Runner>();
    let shared: Runner | null = null;
    let closed = false;
    let built = false;

    /** Fails what was waiting on the runner and makes sure the process is gone. */
    const discard = (runner: Runner, detail: string) =>
      Effect.suspend(() => {
        if (runner.dead) return Effect.void;
        runner.dead = true;
        live.delete(runner);
        if (shared === runner) shared = null;
        const abandoned = [...runner.waiting.values()];
        for (const { url, done } of abandoned) Deferred.doneUnsafe(done, Effect.fail(new RunnerFailed({ url, detail })));
        runner.waiting.clear();
        const close = Scope.close(runner.scope, Exit.void);
        if (!abandoned.length) return close;
        return Effect.logError("Capture runner discarded with captures waiting").pipe(
          Effect.annotateLogs({ detail, urls: abandoned.map((w) => w.url) }),
          Effect.andThen(Metric.update(runnerLost, 1)),
          Effect.andThen(close),
        );
      });

    /** Ends stdin so the runner can close its browser, and kills it if it does not leave. */
    const stop = (runner: Runner) =>
      Effect.suspend(() => {
        Queue.endUnsafe(runner.input);
        return runner.exited.pipe(Effect.timeoutOption(CLOSE_WAIT), Effect.andThen(discard(runner, "The capture process was closed")));
      });

    const onLine = (runner: Runner, line: string): Effect.Effect<void> =>
      Effect.suspend(() => {
        let message: typeof RunnerMessage.Type;
        try {
          message = decode(line);
        } catch {
          return Effect.logWarning("Unreadable line from the capture runner").pipe(Effect.annotateLogs({ line: line.slice(0, 200) }));
        }
        const waiting = runner.waiting.get(message.id);
        if (!waiting) return Effect.void;
        if ("progress" in message) {
          waiting.sink?.(message.progress as CaptureProgress);
          return Effect.void;
        }
        runner.waiting.delete(message.id);
        Deferred.doneUnsafe(
          waiting.done,
          message.result._tag === "Ok" ? Effect.succeed(message.result.value) : Effect.fail(message.result.error),
        );
        return Effect.void;
      });

    const command = (url: string) =>
      Effect.tryPromise({
        try: async (): Promise<readonly [string, ...string[]]> => {
          if (options.command) return options.command;
          if (!built) {
            const result = await Bun.build({
              entrypoints: [RUNNER_ENTRY],
              outdir: RUNNER_OUT_DIR,
              naming: "capture-runner.mjs",
              target: "node",
              format: "esm",
              external: ["playwright"],
            });
            if (!result.success) throw new Error(result.logs.map((l) => String(l)).join("\n"));
            built = true;
          }
          return ["node", RUNNER_OUT];
        },
        catch: (cause) => new BrowserInitFailed({ url, detail: detailOf(cause) }),
      });

    const start = (url: string): Effect.Effect<Runner, HarvestError> =>
      Effect.gen(function* () {
        if (closed) return yield* new RunnerFailed({ url, detail: "The capture process was closed" });
        const [program, ...args] = yield* command(url);
        mkdirSync(workDir, { recursive: true });
        const scope = yield* Scope.fork(home);
        const input = yield* Queue.make<Uint8Array, Cause.Done>();
        const handle = yield* spawner
          .spawn(ChildProcess.make(program, args, { stdin: Stream.fromQueue(input), env: { CAPTURE_WORK_DIR: workDir }, extendEnv: true }))
          .pipe(
            Scope.provide(scope),
            Effect.mapError((cause) => new BrowserInitFailed({ url, detail: detailOf(cause) })),
          );
        const runner: Runner = { scope, input, waiting: new Map(), exited: Effect.ignore(handle.exitCode), dead: false };
        live.add(runner);
        yield* Metric.update(runnerStarts, 1);

        const lines = (stream: typeof handle.stdout, use: (line: string) => Effect.Effect<void>) =>
          stream.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.runForEach((line) => (line.trim() ? use(line) : Effect.void)),
            Effect.ignore,
            Effect.updateContext((_: Context.Context<never>) => own),
            Effect.forkIn(home),
          );
        const reading = yield* lines(handle.stdout, (line) => onLine(runner, line));
        yield* lines(handle.stderr, (line) => relayLog("capture-runner", line));
        yield* handle.exitCode.pipe(
          Effect.map((code) => `The capture runner exited with code ${code}`),
          Effect.catch((cause) => Effect.succeed(`The capture runner was lost: ${detailOf(cause)}`)),
          // what it wrote before leaving still counts
          Effect.tap(() => Fiber.await(reading).pipe(Effect.timeoutOption("1 second"))),
          Effect.flatMap((detail) => discard(runner, detail)),
          Effect.updateContext((_: Context.Context<never>) => own),
          Effect.forkIn(home),
        );
        return runner;
      });

    const sharedRunner = (url: string) =>
      starting.withPermits(1)(
        Effect.suspend(() => (shared ? Effect.succeed(shared) : start(url).pipe(Effect.tap((runner) => Effect.sync(() => (shared = runner)))))),
      );

    /** One request to one runner, answered, failed with the runner, timed out or cancelled. */
    const ask = <A>(
      runner: Runner,
      type: "capture" | "links",
      url: string,
      sink: ProgressSink | undefined,
      read: (value: unknown) => A,
    ): Effect.Effect<A, HarvestError> =>
      Effect.flatMap(Effect.option(Effect.currentParentSpan), (parent) => {
        if (runner.dead) return Effect.fail(new RunnerFailed({ url, detail: "The capture runner exited" }));
        const deadline = type === "links" ? linksDeadlineMs : deadlineMs;
        const id = randomUUID();
        const done = Deferred.makeUnsafe<unknown, HarvestError>();
        runner.waiting.set(id, { url, done, sink });
        const trace = Option.isSome(parent) ? { traceId: parent.value.traceId, spanId: parent.value.spanId, sampled: parent.value.sampled } : undefined;
        send(runner, { type, id, url, ...(trace ? { trace } : {}) });
        return Deferred.await(done).pipe(
          Effect.map(read),
          Effect.timeoutOrElse({
            duration: deadline,
            orElse: () => {
              const detail = `The capture runner gave no answer within ${deadline} ms`;
              const error = new RunnerFailed({ url, detail });
              timeouts.add(error);
              return discard(runner, detail).pipe(Effect.andThen(Effect.fail(error)));
            },
          }),
          Effect.onInterrupt(() => Effect.sync(() => send(runner, { type: "cancel", id }))),
          Effect.ensuring(Effect.sync(() => void runner.waiting.delete(id))),
        );
      });

    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        closed = true;
        return Effect.forEach([...live], stop, { concurrency: "unbounded", discard: true });
      }),
    );

    /**
     * First in the shared runner; after a lost runner, again in a runner of its own.
     * `afterTimeout: false` stops at a request that ran out of time (a links visit, where the browser is waiting).
     */
    const withRetries = <A>(url: string, use: (runner: Runner) => Effect.Effect<A, HarvestError>, afterTimeout = true): Effect.Effect<A, HarvestError> => {
      let tries = 0;
      return Effect.suspend(() => {
        tries += 1;
        if (tries === 1) return sharedRunner(url).pipe(Effect.flatMap(use));
        return Effect.acquireUseRelease(start(url), use, stop);
      }).pipe(Effect.retry({ times: RUNNER_TRIES - 1, while: (error) => error._tag === "RunnerFailed" && (afterTimeout || !timeouts.has(error)) }));
    };

    return {
      capture: (url, onProgress) =>
        withRetries(url, (runner) => ask(runner, "capture", url, onProgress, (value) => fromWire(value as WireCaptureSuccess))).pipe(
          Effect.tap((captured) => Metric.update(captureAttempts, captured.diagnostics.attempts)),
          Effect.withSpan("capture.visit", { attributes: { url } }),
        ),
      links: (url): Effect.Effect<PageLink[], HarvestError> =>
        withRetries(url, (runner) => ask(runner, "links", url, undefined, (value) => (value as WireLinksSuccess).links), false).pipe(
          Effect.withSpan("capture.links", { attributes: { url } }),
        ),
    };
  });
