import { Effect } from "effect";
import { StorageError } from "@core/errors/domain";
import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";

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
        // Content-addressed: if it's already there, the bytes are identical
        // by construction (same hash), so re-writing would be wasted IO.
        try {
          await fs.access(filePath);
        } catch {
          await fs.writeFile(filePath, bytes);
        }
        return hash;
      }),
    get: (hash) => file("blobs.get", () => fs.readFile(pathFor(hash))),
  };
};
