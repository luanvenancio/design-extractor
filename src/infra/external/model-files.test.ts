import { afterEach, describe, expect, it } from "bun:test";
import { createHash } from "crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { makeModelFiles, type ModelFile } from "./model-files";

const BODY = Buffer.from("0123456789".repeat(100));
const file: ModelFile = { path: "maker/model/weights.onnx", url: "https://models.example/weights", size: BODY.length, sha256: createHash("sha256").update(BODY).digest("hex") };

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

type Answer = (from: number, signal: AbortSignal) => Response;
/** Bytes that arrive and then a connection that breaks. */
const cut = (bytes: Buffer, status = 200) =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(bytes));
        setTimeout(() => c.error(new Error("connection lost")), 5);
      },
    }),
    { status },
  );

const setup = (answers: Answer[], options: { part?: Buffer; waits?: number[]; stallMs?: number } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), "models-"));
  dirs.push(dir);
  const at = path.join(dir, file.path);
  if (options.part) {
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(`${at}.part`, options.part);
  }
  const asked: number[] = [];
  const files = makeModelFiles(dir, {
    files: [file],
    waits: options.waits ?? [1, 1],
    ...(options.stallMs ? { stallMs: options.stallMs } : {}),
    fetch: async (_url, init) => {
      const from = Number((init.headers as { range?: string } | undefined)?.range?.match(/\d+/)?.[0] ?? 0);
      asked.push(from);
      return answers[Math.min(asked.length, answers.length) - 1]!(from, init.signal!);
    },
  });
  return { files, asked, at };
};
const rest: Answer = (from) => new Response(BODY.subarray(from), { status: from ? 206 : 200 });

describe("model files", () => {
  it("gets a file once, and knows it is here", async () => {
    const t = setup([rest]);
    expect([t.files.present(), t.files.progress()]).toEqual([false, { done: 0, total: 1000 }]);
    const seen: number[] = [];
    await t.files.get((done) => seen.push(done));
    await t.files.get(() => {});
    expect(readFileSync(t.at)).toEqual(BODY);
    expect([t.files.present(), t.asked, seen.at(-1)]).toEqual([true, [0], 1000]);
  });

  it("carries on from where the connection was lost", async () => {
    const t = setup([() => cut(BODY.subarray(0, 400)), rest]);
    await t.files.get(() => {});
    expect(t.asked).toEqual([0, 400]);
    expect(readFileSync(t.at)).toEqual(BODY);
  });

  it("carries on from what an earlier run of the app left", async () => {
    const t = setup([rest], { part: BODY.subarray(0, 700) });
    expect(t.files.progress().done).toBe(700);
    await t.files.get(() => {});
    expect(t.asked).toEqual([700]);
    expect(readFileSync(t.at)).toEqual(BODY);
  });

  it("starts over when the server sends the whole file instead of the rest", async () => {
    const t = setup([() => new Response(BODY, { status: 200 })], { part: BODY.subarray(0, 700) });
    await t.files.get(() => {});
    expect(readFileSync(t.at)).toEqual(BODY);
  });

  it("never keeps a file with other contents than expected", async () => {
    const t = setup([() => new Response(Buffer.alloc(1000, "x"))]);
    await expect(t.files.get(() => {})).rejects.toThrow("not the expected file");
    expect([t.files.present(), existsSync(t.at), existsSync(`${t.at}.part`)]).toEqual([false, false, false]);
    expect(t.asked.length).toBe(3);
  });

  it("gives up on a connection that goes quiet, and keeps what it got", async () => {
    const quiet: Answer = (from, signal) =>
      new Response(
        new ReadableStream({
          start(c) {
            if (!from) c.enqueue(new Uint8Array(BODY.subarray(0, 300)));
            signal.addEventListener("abort", () => c.error(new Error("aborted")));
          },
        }),
        { status: from ? 206 : 200 },
      );
    const t = setup([quiet], { stallMs: 20 });
    await expect(t.files.get(() => {})).rejects.toThrow();
    expect(t.files.progress().done).toBe(300);
  });
});
