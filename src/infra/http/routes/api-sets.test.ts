import { afterAll, describe, expect, it } from "bun:test";
import { Effect, Exit, Scope } from "effect";
import type { Library } from "@infra/composition-root";
import { recordLogs } from "@infra/observability/testing";
import { makeCaptureQueue } from "@infra/queue/in-process-queue";
import { openDatabase } from "@infra/sqlite/db";
import { createApiHandler } from "../handlers";

const db = openDatabase(":memory:");
const scope = Scope.makeUnsafe();
afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));
const queue = Effect.runSync(
  makeCaptureQueue({
    db,
    defaultPages: 1,
    // never finishes: these tests look at what was asked for
    run: () => Effect.never,
    onEvent: () => {},
    onInterrupted: () => Effect.void,
  }).pipe(Scope.provide(scope), Effect.provide(recordLogs().layer)),
);
const { handler } = createApiHandler({ db, queue, observability: recordLogs().layer } as unknown as Library);

const call = async (method: string, path: string, body?: unknown) => {
  const res = await handler(
    new Request("http://x/api" + path, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) }),
  );
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
};

describe("sets api", () => {
  it("creates, lists, renames, archives and deletes a set", async () => {
    const made = await call("POST", "/sets", { name: "  Pricing  ", urls: ["https://www.a.example/x/"] });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ name: "Pricing", urls: ["https://a.example/x"], archived: false });
    const id = made.body.id as string;

    expect((await call("GET", "/sets")).body.data).toEqual([made.body]);
    expect((await call("PATCH", `/sets/${id}`, { name: "Plans", archived: true })).body).toMatchObject({ name: "Plans", archived: true });
    const pages = await call("PUT", `/sets/${id}/pages`, { add: ["https://b.example"], remove: ["https://a.example/x"] });
    expect([pages.status, pages.body.urls]).toEqual([200, ["https://b.example"]]);

    expect((await call("DELETE", `/sets/${id}`)).status).toBe(204);
    expect((await call("GET", "/sets")).body.data).toEqual([]);
  });

  it("keeps the id and date it is given, for an undo", async () => {
    const made = await call("POST", "/sets", { id: "known", name: "Back", createdAt: 7 });
    expect(made.body).toMatchObject({ id: "known", createdAt: 7 });
    await call("DELETE", "/sets/known");
  });

  it("refuses a name that is empty or too long, and too many addresses", async () => {
    for (const name of ["   ", "n".repeat(121)]) {
      const res = await call("POST", "/sets", { name });
      expect([res.status, typeof res.body.error]).toEqual([400, "string"]);
    }
    const id = (await call("POST", "/sets", { name: "n".repeat(120) })).body.id as string;
    expect((await call("PATCH", `/sets/${id}`, { name: " " })).status).toBe(400);
    const many = Array.from({ length: 2001 }, (_, i) => `https://a.example/${i}`);
    expect((await call("PUT", `/sets/${id}/pages`, { add: many })).status).toBe(400);
    expect((await call("POST", "/sets", { name: "x", urls: many })).status).toBe(400);
    await call("DELETE", `/sets/${id}`);
  });

  it("passes the set of a capture request to the queue", async () => {
    const res = await call("POST", "/captures", { urls: ["https://queued.example"], set: "s9" });
    expect(res.status).toBe(202);
    expect(db.query("SELECT job_id, set_id FROM job_sets").all()).toEqual([{ job_id: res.body.jobs[0].jobId, set_id: "s9" }]);
  });

  it("answers 404 for a set that is not there", async () => {
    expect((await call("PATCH", "/sets/nope", { name: "x" })).status).toBe(404);
    expect((await call("PUT", "/sets/nope/pages", { add: [] })).status).toBe(404);
    expect((await call("DELETE", "/sets/nope")).status).toBe(404);
  });
});
