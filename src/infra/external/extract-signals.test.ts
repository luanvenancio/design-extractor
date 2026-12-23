import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as BunServices from "@effect/platform-bun/BunServices";
import { Effect, Exit, Scope } from "effect";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { recordLogs } from "@infra/observability/testing";
import type { SignalProfile } from "@core/domain/types";
import { makeSubprocessHarvester } from "./subprocess-harvester";

// Everything that made real captures wrong: <body> colours nobody sees, a full-width <main>,
// a tiny h1 next to the real headline, a generated font name, a modern colour syntax.
const PAGE = `<!doctype html><title>Fixture</title>
<style>
  body { margin: 0; background: #fff; color: #000; font: 16px sans-serif }
  main { background: #141414; color: #ededed; font-family: "Geist-2f87df0aa468ec80", Georgia; min-height: 1400px; padding-top: 40px }
  .column { width: 800px; margin: 0 auto }
  h1 { font-size: 12px }
  .headline { font-size: 64px; font-weight: 700; color: oklch(1 0 0); font-family: Georgia }
  .hidden { display: none; font-size: 200px }
</style>
<main><div class="column">
  <h1>Product</h1>
  <div class="headline">The real headline of this page</div>
  <div class="hidden">Nobody ever sees this very large text</div>
  ${"<p>Body text that a visitor actually reads, long enough to outweigh every other piece of text on the page.</p>".repeat(8)}
</div></main>`;

const server = Bun.serve({ port: 0, fetch: () => new Response(PAGE, { headers: { "content-type": "text/html" } }) });
const scope = Scope.makeUnsafe();
let signals: SignalProfile;

beforeAll(async () => {
  const quiet = recordLogs().layer;
  const harvester = await Effect.runPromise(
    makeSubprocessHarvester({ workDir: mkdtempSync(path.join(tmpdir(), "extract-")) }).pipe(Scope.provide(scope), Effect.provide(BunServices.layer), Effect.provide(quiet)),
  );
  signals = (await Effect.runPromise(harvester.capture(`http://localhost:${server.port}/`).pipe(Effect.provide(quiet)))).snapshot.signals;
}, 60_000);

afterAll(async () => {
  await Effect.runPromise(Scope.close(scope, Exit.void));
  server.stop(true);
});

describe("what is read from a page", () => {
  it("takes the colours of the text people read, not of <body>", () => {
    expect(signals.dominantColors).toEqual(["rgb(20, 20, 20)", "rgb(237, 237, 237)"]);
  });
  it("takes the largest visible text as the heading", () => {
    expect([signals.headingFont, signals.headingSize, signals.bodySize, signals.typographyRatio]).toEqual([{ family: "Georgia", weight: 700 }, 64, 16, 4]);
  });
  it("takes the body font from most of the text", () => {
    expect(signals.bodyFont.family).toBe("Geist-2f87df0aa468ec80");
  });
  it("measures the column the text sits in", () => {
    expect(signals.mainContentWidth).toBeGreaterThan(600);
    expect(signals.mainContentWidth).toBeLessThanOrEqual(800);
  });
});
