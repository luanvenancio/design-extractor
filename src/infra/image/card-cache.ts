import { Effect } from "effect";
import { StorageError } from "@core/errors/domain";
import { promises as fs } from "fs";
import path from "path";
import { writeFileAtomic } from "@infra/fs/write-atomic";
import type { BlobStore } from "@infra/sqlite/blob-store";
import { cardPicture, pagePicture, type CardWidth } from "./screenshot";

/** The widths made when a capture is saved: what the canvas shows at fit and at 100%, which is where a wait would be seen. */
export const WARM_WIDTHS: readonly CardWidth[] = [120, 240];

/** Made soon after, when nothing waits for them: a card seen close, and the start of the details panel. */
const LATER_WIDTHS: readonly CardWidth[] = [480];

/** A blob name such as "jpg:ab12…" as a file name. */
const fileSafe = (asset: string) => asset.replace(/[^a-z0-9.]+/gi, "-");

/** Being made right now, by file: a second request for one waits for it instead of making it too. */
const making = new Map<string, Promise<Buffer>>();

const kept = (file: string, make: () => Promise<Buffer>): Effect.Effect<Buffer, StorageError> =>
  Effect.tryPromise({
    catch: (cause) => new StorageError({ operation: "cards.picture", cause }),
    try: () =>
      fs.readFile(file).catch(() => {
        const running = making.get(file);
        if (running) return running;
        const made = make()
          .then(async (bytes) => (await writeFileAtomic(file, bytes), bytes))
          .finally(() => making.delete(file));
        making.set(file, made);
        return made;
      }),
  });

const cardFile = (derivedDir: string, asset: string, width: CardWidth) => path.join(derivedDir, `${fileSafe(asset)}.c${width}.jpg`);
const pageFile = (derivedDir: string, asset: string) => path.join(derivedDir, `${fileSafe(asset)}.page.jpg`);

/** The picture a card shows at one width: read from the library's derived folder, or made and kept there. */
export const cachedCardPicture = (blobs: BlobStore, derivedDir: string, asset: string, width: CardWidth): Effect.Effect<Buffer, StorageError> =>
  kept(cardFile(derivedDir, asset, width), () => cardPicture(blobs.pathFor(asset), width));

/** The whole page at the width the details panel shows it: the original is a hundred megabytes and more once decoded. */
export const cachedPagePicture = (blobs: BlobStore, derivedDir: string, asset: string): Effect.Effect<Buffer, StorageError> =>
  kept(pageFile(derivedDir, asset), () => pagePicture(blobs.pathFor(asset)));

/** Makes the pictures the save did not wait for. Those already there cost one look at the folder. */
export const makeLaterPictures = (blobs: BlobStore, derivedDir: string, asset: string): Effect.Effect<void, StorageError> =>
  Effect.gen(function* () {
    const has = (file: string) => Effect.promise(() => fs.access(file).then(() => true, () => false));
    for (const width of [...WARM_WIDTHS, ...LATER_WIDTHS]) if (!(yield* has(cardFile(derivedDir, asset, width)))) yield* cachedCardPicture(blobs, derivedDir, asset, width);
    if (!(yield* has(pageFile(derivedDir, asset)))) yield* cachedPagePicture(blobs, derivedDir, asset);
  });

export const warmCardPictures = (blobs: BlobStore, derivedDir: string, asset: string): Effect.Effect<void, StorageError> =>
  Effect.forEach(WARM_WIDTHS, (width) => cachedCardPicture(blobs, derivedDir, asset, width), { discard: true });
