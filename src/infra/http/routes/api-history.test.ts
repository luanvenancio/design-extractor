import { Effect } from "effect";
import { describe, expect, it } from "bun:test";
import type { Library } from "@infra/composition-root";
import { recordLogs } from "@infra/observability/testing";
import { openDatabase } from "@infra/sqlite/db";
import { createFailureRepository } from "@infra/sqlite/failure-repository";
import { MAX_VERSIONS } from "@infra/sqlite/library-queries";
import { createApiHandler } from "../handlers";

const build = () => {
  const db = openDatabase(":memory:");
  const queued: string[] = [];
  const insert = (id: string, url: string, at: number) =>
    db.run(`INSERT INTO captures (id, url, url_raw, content_hash, captured_at, status, screenshot_asset, dom_asset) VALUES (?, ?, ?, ?, ?, 'complete', 'a', 'd')`, [id, url, url, id, at]);
  const library = {
    db,
    failures: createFailureRepository(db),
    observability: recordLogs().layer,
    queue: { enqueue: (urls: string[]) => Effect.sync(() => urls.map((url) => (queued.push(url), { jobId: `j-${queued.length}`, url }))), status: Effect.succeed({ counts: { queued: 0, running: 0 } }) },
  } as unknown as Library;
  const { handler } = createApiHandler(library);
  const api = { request: (path: string, init?: RequestInit) => handler(new Request("http://x/api" + path, init)) };
  return { api, db, insert, queued };
};

describe("api: history of an address", () => {
  it("serves the history, counts versions on the list, and deletes one version", async () => {
    const { api, insert } = build();
    insert("a1", "https://a.example", 1);
    insert("a2", "https://a.example", 2);
    insert("b1", "https://b.example", 3);

    const list = (await (await api.request("/captures")).json()) as { data: { id: string; versions: number }[] };
    expect(list.data.map((c) => [c.id, c.versions])).toEqual([["b1", 1], ["a2", 2]]);
    expect(((await (await api.request("/captures?all=1")).json()) as { data: unknown[] }).data).toHaveLength(3);
    const byId = (await (await api.request("/captures?ids=a1")).json()) as { data: { id: string; older?: boolean }[] };
    expect(byId.data).toMatchObject([{ id: "a1", older: true }]);

    const history = (await (await api.request("/captures/a1/history")).json()) as { count: number; versions: { id: string }[]; limit: number };
    expect(history.versions.map((v) => v.id)).toEqual(["a2", "a1"]);
    expect(history.limit).toBe(MAX_VERSIONS);
    expect((await api.request("/captures/nope/history")).status).toBe(404);

    expect((await api.request("/captures/a2", { method: "DELETE" })).status).toBe(204);
    expect((await api.request("/captures/a2", { method: "DELETE" })).status).toBe(404);
    const after = (await (await api.request("/captures")).json()) as { data: { id: string; versions: number }[] };
    expect(after.data.map((c) => [c.id, c.versions])).toEqual([["b1", 1], ["a1", 1]]);
  });

  it("takes no more versions of an address at the safety cap, and says so", async () => {
    const { api, insert, queued } = build();
    for (let i = 0; i < MAX_VERSIONS; i++) insert(`c${i}`, "https://c.example", i);
    insert("d1", "https://d.example", 1);

    const again = await api.request("/captures/c0/recapture", { method: "POST" });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toContain(String(MAX_VERSIONS));

    const post = (urls: string[]) => api.request("/captures", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls }) });
    expect((await post(["https://c.example"])).status).toBe(409);
    const mixed = await post(["https://c.example", "https://d.example"]);
    expect(mixed.status).toBe(202);
    expect(((await mixed.json()) as { capped: string[] }).capped).toHaveLength(1);
    expect(queued).toEqual(["https://d.example/"]);

    expect((await api.request("/captures/d1/recapture", { method: "POST" })).status).toBe(202);
  });
});
