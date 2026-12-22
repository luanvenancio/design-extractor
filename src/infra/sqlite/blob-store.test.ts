import { Effect } from "effect";
import { describe, expect, it, afterAll } from "bun:test";
import { promises as fs } from "fs";
import os from "os";
import path from "path";
import { createFileBlobStore } from "./blob-store";

const tmpDirs: string[] = [];
const makeTmpDir = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "blob-store-test-"));
  tmpDirs.push(dir);
  return dir;
};

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("createFileBlobStore", () => {
  it("round-trips bytes through put/get", async () => {
    const store = createFileBlobStore(await makeTmpDir());
    const bytes = new TextEncoder().encode("hello design");

    const hash = await Effect.runPromise(store.put(bytes, "png"));
    const back = await Effect.runPromise(store.get(hash));

    expect(new TextDecoder().decode(back)).toBe("hello design");
  });

  it("dedupes identical content under the same hash, regardless of how many times it's written", async () => {
    const store = createFileBlobStore(await makeTmpDir());
    const bytes = new TextEncoder().encode("identical screenshot bytes");

    const hashA = await Effect.runPromise(store.put(bytes, "png"));
    const hashB = await Effect.runPromise(store.put(bytes, "png"));

    expect(hashA).toBe(hashB);
    expect(await Effect.runPromise(store.has(hashA))).toBe(true);
  });

  it("gives different content different hashes", async () => {
    const store = createFileBlobStore(await makeTmpDir());
    const hashA = await Effect.runPromise(store.put(new TextEncoder().encode("A"), "png"));
    const hashB = await Effect.runPromise(store.put(new TextEncoder().encode("B"), "png"));

    expect(hashA).not.toBe(hashB);
  });
});
