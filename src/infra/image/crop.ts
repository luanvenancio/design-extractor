import sharp from "sharp";
import type { Box } from "@core/logic/look";

/** The width of the page the capture browser draws; the screenshot is this times the device scale. */
const PAGE_WIDTH = 1280;

/**
 * The piece of a screenshot a box of the page covers, with a little around it.
 * Null when the box is below what the screenshot kept, or the piece is one flat colour.
 */
export const cropBox = async (file: string, box: Box, around: number): Promise<Buffer | null> => {
  const { width = 0, height = 0 } = await sharp(file).metadata();
  const scale = width / PAGE_WIDTH;
  const at = (v: number) => Math.round(v * scale);
  const left = Math.max(0, at(box.left - around));
  const top = Math.max(0, at(box.top - around));
  const w = Math.min(width, at(box.left + box.width + around)) - left;
  const h = Math.min(height, at(box.top + box.height + around)) - top;
  if (w < 1 || h < 1) return null;
  const piece = await sharp(file).extract({ left, top, width: w, height: h }).png().toBuffer();
  // one colour from edge to edge: something that had not been drawn when the picture was taken
  const spread = Math.max(...(await sharp(piece).stats()).channels.map((c) => c.stdev));
  return spread < 6 ? null : piece;
};
