import { Effect } from "effect";
import { StorageError } from "@core/errors/domain";
import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import { writeFileAtomic } from "@infra/fs/write-atomic";

/**
 * Content-addressable blob storage (ADR-3). A blob's name IS the sha256 of
 * its bytes, so identical screenshots/DOM dumps across recaptures are
 * stored once automatically — dedup falls out of the naming scheme, no
 * extra bookkeeping needed.
 */
export interface BlobStore {
  readonly put: (bytes: Uint8Array, extension: string) => Effect.Effect<string, StorageError>;
  readonly get: (hash: string) => Effect.Effect<Buffer, StorageError>;
  readonly has: (hash: string) => Effect.Effect<boolean>;
  readonly pathFor: (hash: string) => string;
}

const hashOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export const createFileBlobStore = (baseDir: string): BlobStore => {
  const pathFor = (hash: string): string => {
    const [ext, digest] = hash.split(":", 2) as [string, string];
    return path.join(baseDir, digest.slice(0, 2), `${digest}.${ext}`);
  };
  const file = <A>(operation: string, run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (cause) => new StorageError({ operation, cause }) });

  return {
    pathFor,
    has: (hash) =>
      Effect.promise(() =>
        fs.access(pathFor(hash)).then(
          () => true,
          () => false,
        ),
      ),
    put: (bytes, extension) =>
      file("blobs.put", async () => {
        const digest = hashOf(bytes);
        const hash = `${extension}:${digest}`;
        const filePath = pathFor(hash);
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        // Content-addressed: a file of the right length is already these bytes, so it is not
        // written again. A shorter one is left over from a crash and is replaced.
        const size = await fs.stat(filePath).then((s) => s.size, () => -1);
        if (size !== bytes.length) await writeFileAtomic(filePath, bytes);
        return hash;
      }),
    get: (hash) => file("blobs.get", () => fs.readFile(pathFor(hash))),
  };
};
