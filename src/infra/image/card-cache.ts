import { Effect } from "effect";
import { StorageError } from "@core/errors/domain";
import { promises as fs } from "fs";
import path from "path";
import { writeFileAtomic } from "@infra/fs/write-atomic";
import type { BlobStore } from "@infra/sqlite/blob-store";
import { cardPicture, type CardWidth } from "./screenshot";

/** The widths made when a capture is saved: what the canvas shows at fit and at 100%, which is where a wait would be seen. */
export const WARM_WIDTHS: readonly CardWidth[] = [120, 240];

/** A blob name such as "jpg:ab12…" as a file name. */
const fileSafe = (asset: string) => asset.replace(/[^a-z0-9.]+/gi, "-");

/** The picture a card shows at one width: read from the library's derived folder, or made and kept there. */
export const cachedCardPicture = (blobs: BlobStore, derivedDir: string, asset: string, width: CardWidth): Effect.Effect<Buffer, StorageError> =>
  Effect.tryPromise({
    catch: (cause) => new StorageError({ operation: "cards.picture", cause }),
    try: async () => {
      const cached = path.join(derivedDir, `${fileSafe(asset)}.c${width}.jpg`);
      try {
        return await fs.readFile(cached);
      } catch {
        const bytes = await cardPicture(blobs.pathFor(asset), width);
        await writeFileAtomic(cached, bytes);
        return bytes;
      }
    },
  });

export const warmCardPictures = (blobs: BlobStore, derivedDir: string, asset: string): Effect.Effect<void, StorageError> =>
  Effect.forEach(WARM_WIDTHS, (width) => cachedCardPicture(blobs, derivedDir, asset, width), { discard: true });
