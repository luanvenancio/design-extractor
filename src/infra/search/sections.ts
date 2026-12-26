import { promises as fs } from "fs";
import { randomUUID } from "crypto";
import { tmpdir } from "os";
import path from "path";
import sharp from "sharp";
import type { Database } from "bun:sqlite";
import { Effect } from "effect";
import { EnrichmentFailed } from "@core/errors/domain";
import type { IModels } from "@core/domain/ports";
import { answersSearch, rankSections, shapeSections, type RawSection, type Section, type QueryVectors } from "@core/logic/sections";
import type { BlobStore } from "@infra/sqlite/blob-store";
import { query } from "@infra/sqlite/query";
import type { EnrichmentProducer } from "./reprocess";

export type StoredSection = Section & { readonly picture: number[] | null; readonly words: number[] | null };
export type SectionsPayload = { readonly sections: readonly StoredSection[] };

/** The width of the page the capture browser draws; the screenshot is this times the device scale. */
const PAGE_WIDTH = 1280;
/** The square the image model is shown: the whole section fitted into it, so a wide one keeps its sides. */
const SQUARE = 448;

/** The part of a screenshot one section covers. */
export const cropSection = async (source: string | Buffer, section: { top: number; height: number }): Promise<Buffer> => {
  const { width = 0, height = 0 } = await sharp(source).metadata();
  const scale = width / PAGE_WIDTH;
  const top = Math.min(Math.round(section.top * scale), height - 1);
  return sharp(source)
    .extract({ left: 0, top, width, height: Math.min(Math.round(section.height * scale), height - top) })
    .resize({ width: PAGE_WIDTH, withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toBuffer();
};

export const sectionsProducer = (blobs: BlobStore, models: IModels): EnrichmentProducer<SectionsPayload> => ({
  kind: "sections",
  producer: "dom-blocks",
  // v2: vectors from the compressed models
  producerVersion: "v2",
  compute: (capture) =>
    Effect.gen(function* () {
      const fail = (cause: unknown) => new EnrichmentFailed({ kind: "sections", cause });
      const bytes = yield* blobs.get(capture.dom_asset);
      const screenshot = blobs.pathFor(capture.screenshot_asset);
      const { raw, pageHeight } = yield* Effect.tryPromise({
        try: async () => {
          const snapshot = JSON.parse(bytes.toString("utf8")) as { sections?: RawSection[] };
          const { width = PAGE_WIDTH, height = 0 } = await sharp(screenshot).metadata();
          return { raw: snapshot.sections ?? [], pageHeight: height / (width / PAGE_WIDTH) };
        },
        catch: fail,
      });
      const sections: StoredSection[] = [];
      for (const section of shapeSections(raw, pageHeight)) {
        const file = path.join(tmpdir(), `section-${randomUUID()}.png`);
        const flat = yield* Effect.tryPromise({
          try: async () => {
            const crop = await cropSection(screenshot, section);
            await sharp(crop).resize(SQUARE, SQUARE, { fit: "contain", background: "#808080" }).png().toFile(file);
            // one colour from edge to edge: a spacer, or something that had not appeared yet
            return Math.max(...(await sharp(crop).stats()).channels.map((c) => c.stdev)) < 6;
          },
          catch: fail,
        });
        if (!flat) {
          const picture = yield* models.embedImage(file);
          const words = section.text.length > 20 ? yield* models.embedText(section.text.slice(0, 1000)) : null;
          sections.push({ ...section, picture, words });
        }
        yield* Effect.promise(() => fs.rm(file, { force: true }));
      }
      return { sections };
    }),
});

export type SectionHit = {
  readonly captureId: string;
  readonly url: string;
  readonly title: string;
  readonly index: number;
  readonly kind: Section["kind"];
  readonly top: number;
  readonly height: number;
  readonly text: string;
  /** Good enough to stand for its site in a search of the whole library. */
  readonly answers: boolean;
};

/** Every section of the newest capture of each address, block pages left out. */
const allSections = (db: Database) => {
  const rows = db
    .query(
      `SELECT c.id, c.url, e.payload_json,
              (SELECT payload_json FROM enrichments s WHERE s.capture_id = c.id AND s.kind = 'signals' ORDER BY s.created_at DESC LIMIT 1) AS signals
       FROM captures c JOIN enrichments e ON e.rowid = (SELECT rowid FROM enrichments WHERE capture_id = c.id AND kind = 'sections' ORDER BY created_at DESC, rowid DESC LIMIT 1)
       WHERE c.status != 'blocked'
         AND NOT EXISTS (SELECT 1 FROM captures n WHERE n.url = c.url AND (n.captured_at > c.captured_at OR (n.captured_at = c.captured_at AND n.rowid > c.rowid)))`,
    )
    .all() as { id: string; url: string; payload_json: string; signals: string | null }[];
  return rows.flatMap((r) => {
    const title = r.signals ? ((JSON.parse(r.signals) as { title?: string }).title ?? "") : "";
    return (JSON.parse(r.payload_json) as SectionsPayload).sections.map((s, index) => ({ ...s, captureId: r.id, url: r.url, title, index }));
  });
};

export const searchSections = (db: Database, q: string, vectors: QueryVectors, limit: number) =>
  query("search.sections", (): SectionHit[] => {
    const sections = allSections(db);
    return rankSections(q, sections, vectors)
      .slice(0, limit)
      .map((i) => {
        const { picture: _, words: __, ...hit } = sections[i]!;
        return { ...hit, text: hit.text.slice(0, 200), answers: answersSearch(q, sections[i]!, vectors) };
      });
  });

/** One section of one capture, for its picture. */
export const findSection = (db: Database, captureId: string, index: number) =>
  query("search.section", (): StoredSection | null => {
    const row = db.query(`SELECT payload_json FROM enrichments WHERE capture_id = ? AND kind = 'sections' ORDER BY created_at DESC LIMIT 1`).get(captureId) as { payload_json: string } | null;
    return row ? ((JSON.parse(row.payload_json) as SectionsPayload).sections[index] ?? null) : null;
  });
