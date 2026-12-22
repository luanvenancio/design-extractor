import { afterEach, describe, expect, it } from "bun:test";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Effect, Exit, Fiber, Scope } from "effect";
import { mkdtempSync, readdirSync } from "fs";
import { tmpdir } from "os";
import { recordLogs } from "@infra/observability/testing";
import path from "path";
import { makeSubprocessHarvester } from "./subprocess-harvester";

const quiet = recordLogs().layer;
const open: Scope.Closeable[] = [];
afterEach(async () => {
  for (const scope of open.splice(0)) await Effect.runPromise(Scope.close(scope, Exit.void));
});

const setup = async (deadlineMs?: number, layer = quiet, linksDeadlineMs?: number) => {
  const workDir = mkdtempSync(path.join(tmpdir(), "runner-"));
  const scope = Scope.makeUnsafe();
  open.push(scope);
  const harvester = await Effect.runPromise(
    makeSubprocessHarvester({
      workDir,
      command: ["node", path.join(import.meta.dir, "fixtures", "fake-runner.mjs")],
      ...(deadlineMs === undefined ? {} : { deadlineMs }),
      ...(linksDeadlineMs === undefined ? {} : { linksDeadlineMs }),
    }).pipe(Scope.provide(scope), Effect.provide(BunServices.layer), Effect.provide(layer)),
  );
  const capture = (url: string) => Effect.runPromise(harvester.capture(url).pipe(Effect.provide(quiet)));
  const failure = (url: string) => Effect.runPromise(Effect.flip(harvester.capture(url)).pipe(Effect.provide(quiet)));
  return { workDir, scope, harvester, capture, failure };
};

const until = async (what: () => boolean) => {
  for (let i = 0; i < 200 && !what(); i++) await Bun.sleep(10);
  expect(what()).toBe(true);
};

describe("subprocess harvester", () => {
  it("returns a capture", async () => {
    const t = await setup();
    const captured = await t.capture("https://ok.example");
    expect([captured.snapshot.url, captured.snapshot.timestamp.getUTCFullYear()]).toEqual(["https://ok.example", 2026]);
  });

  it("starts a new runner after a crash and retries", async () => {
    const t = await setup();
    expect((await t.capture("https://crash-once.example")).snapshot.meta.title).toBe("ok");
  });

  it("gives up after 3 tries", async () => {
    const t = await setup();
    const error = await t.failure("https://crash.example");
    expect([error._tag, error.url]).toEqual(["RunnerFailed", "https://crash.example"]);
  });

  it("neighbours of a crashing page still finish", async () => {
    const t = await setup();
    const [neighbour, crasher] = await Promise.all([t.capture("https://slow.example"), t.failure("https://crash.example")]);
    expect([neighbour.snapshot.meta.title, crasher._tag]).toEqual(["ok", "RunnerFailed"]);
  });

  it("kills a silent runner", async () => {
    const t = await setup(200);
    expect((await t.failure("https://hang.example"))._tag).toBe("RunnerFailed");
  });

  it("tells the runner when a capture is cancelled", async () => {
    const t = await setup();
    let started = false;
    const fiber = Effect.runFork(t.harvester.capture("https://wait.example", () => (started = true)));
    await until(() => started);
    await Effect.runPromise(Fiber.interrupt(fiber));
    await until(() => readdirSync(t.workDir).some((name) => name.startsWith("cancelled-")));
  });

  it("reads a page's menu links", async () => {
    const t = await setup();
    expect(await Effect.runPromise(t.harvester.links("https://ok.example"))).toEqual([{ href: "https://ok.example/about", text: "About" }]);
  });

  it("reads the links again in a new runner after a crash", async () => {
    const t = await setup();
    expect(await Effect.runPromise(t.harvester.links("https://crash-once.example"))).toEqual([{ href: "https://crash-once.example/about", text: "About" }]);
  });

  it("gives up reading links after 3 tries", async () => {
    const t = await setup();
    const error = await Effect.runPromise(Effect.flip(t.harvester.links("https://crash.example")));
    expect([error._tag, error.url]).toEqual(["RunnerFailed", "https://crash.example"]);
  });

  it("gives a links visit its own, shorter deadline, tried once", async () => {
    // far under the capture deadline, so the answer must come from the links deadline
    const t = await setup(60_000, quiet, 200);
    const started = performance.now();
    const error = await Effect.runPromise(Effect.flip(t.harvester.links("https://hang.example")));
    expect(error._tag).toBe("RunnerFailed");
    expect(error.detail).toContain("200 ms");
    // a page that hangs a runner is not tried in two more: that would outlast the request
    expect(readdirSync(t.workDir).filter((name) => name.startsWith("hung-"))).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("closes the runner with its scope", async () => {
    const t = await setup();
    await t.capture("https://ok.example");
    const started = performance.now();
    await Effect.runPromise(Scope.close(t.scope, Exit.void));
    expect(performance.now() - started).toBeLessThan(4000);
    expect(readdirSync(t.workDir)).toContain("left-cleanly");
    expect((await t.failure("https://ok.example"))._tag).toBe("RunnerFailed");
  });

  it("does not give the runner's lines the fields of the job that started it", async () => {
    const logs = recordLogs();
    const t = await setup(undefined, logs.layer);
    await Effect.runPromise(t.harvester.capture("https://noisy.example").pipe(Effect.annotateLogs({ jobId: "first" }), Effect.provide(logs.layer)));
    await until(() => logs.lines.some((l) => l.message === "noise"));
    expect(logs.lines.find((l) => l.message === "noise")?.annotations).toEqual({ source: "capture-runner" });
  });
});
