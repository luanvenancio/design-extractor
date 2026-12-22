import { describe, expect, it } from "bun:test";
import { Effect, Exit, Metric, Scope } from "effect";
import { openDatabase } from "@infra/sqlite/db";
import { createApiHandler } from "@infra/http/handlers";
import { makeCaptureQueue } from "@infra/queue/in-process-queue";
import { captureJobs, httpRequests } from "@core/observability/metrics";
import type { Library } from "@infra/composition-root";
import { relayLog } from "./relay";
import { recordLogs } from "./testing";

describe("observability", () => {
  it("logs a job that could not be recorded", async () => {
    const logs = recordLogs();
    const scope = Scope.makeUnsafe();
    const queue = await Effect.runPromise(
      makeCaptureQueue({
        db: openDatabase(":memory:"),
        defaultPages: 1,
        run: () => Effect.succeed({ kind: "capture" as const, id: "c1" }),
        onEvent: (event) => {
          if (event.state === "done") throw new Error("socket gone");
        },
        onInterrupted: () => Effect.void,
      }).pipe(Scope.provide(scope), Effect.provide(logs.layer)),
    );
    const [job] = await Effect.runPromise(queue.enqueue(["https://a.example/"]));
    await Bun.sleep(20);
    await Effect.runPromise(Scope.close(scope, Exit.void));

    const line = logs.lines.find((l) => l.message === "Recording a capture job failed");
    expect(line?.level).toBe("ERROR");
    expect(line?.cause).toContain("socket gone");
    expect(line?.annotations).toEqual({ jobId: job!.jobId, url: "https://a.example/" });
  });

  it("logs and counts a request that crashes", async () => {
    const logs = recordLogs();
    const api = createApiHandler({
      observability: logs.layer,
      failures: {
        list: () => {
          throw new Error("disk on fire");
        },
      },
      db: openDatabase(":memory:"),
    } as unknown as Library);
    const response = await api.handler(new Request("http://localhost/api/captures"));
    await api.dispose();

    expect(response.status).toBe(500);
    const line = logs.lines.find((l) => l.message === "Request failed");
    expect(line?.cause).toContain("disk on fire");
    const counted = await Effect.runPromise(Metric.value(Metric.withAttributes(httpRequests, { method: "GET", status: "500" })));
    expect(counted.count).toBeGreaterThanOrEqual(1);
  });

  it("keeps the level and fields of a line from another process", async () => {
    const logs = recordLogs();
    const line = JSON.stringify({ level: "ERROR", message: "Capture failed after retries", annotations: { url: "https://a.example/" } });
    await Effect.runPromise(Effect.all([relayLog("capture-runner", line), relayLog("capture-runner", "(node) Warning")]).pipe(Effect.provide(logs.layer)));

    expect(logs.lines.map((l) => [l.level, l.message])).toEqual([
      ["ERROR", "Capture failed after retries"],
      ["WARN", "(node) Warning"],
    ]);
    expect(logs.lines[0]!.annotations).toEqual({ url: "https://a.example/", source: "capture-runner" });
  });

  it("counts finished jobs by outcome", async () => {
    const count = () => Effect.runPromise(Metric.value(Metric.withAttributes(captureJobs, { outcome: "failure" }))).then((m) => m.count);
    const before = await count();
    const scope = Scope.makeUnsafe();
    const queue = await Effect.runPromise(
      makeCaptureQueue({
        db: openDatabase(":memory:"),
        defaultPages: 1,
        run: () => Effect.succeed({ kind: "failure" as const, id: "f1" }),
        onEvent: () => {},
        onInterrupted: () => Effect.void,
      }).pipe(Scope.provide(scope), Effect.provide(recordLogs().layer)),
    );
    await Effect.runPromise(queue.enqueue(["https://b.example/"]));
    await Bun.sleep(20);
    await Effect.runPromise(Scope.close(scope, Exit.void));
    expect((await count()) - before).toBe(1);
  });
});
