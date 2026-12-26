import sharp from "sharp";
import type { ColorPalettePayload, PaletteColor } from "@core/domain/capture";

type Source = Buffer | string;

/** Widths a card picture may be asked at. Keep in step with the canvas. */
export const CARD_WIDTHS = [120, 240, 480, 960, 1280] as const;
export type CardWidth = (typeof CARD_WIDTHS)[number];
/** A card shows the top of the page, at most this many times as tall as wide. */
export const CARD_MAX_RATIO = 1.7;

const CARD_QUALITY: Record<CardWidth, number> = { 120: 70, 240: 78, 480: 80, 960: 84, 1280: 90 };

export const isCardWidth = (n: number): n is CardWidth => (CARD_WIDTHS as readonly number[]).includes(n);

export const imageSize = async (source: Source): Promise<{ width: number; height: number }> => {
  const meta = await sharp(source).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
};

/** The part of a screenshot a card shows, at the requested width (never enlarged). */
export const cardPicture = async (source: Source, width: CardWidth): Promise<Buffer> => {
  const { width: w, height: h } = await imageSize(source);
  const cropHeight = Math.min(h, Math.round(w * CARD_MAX_RATIO));
  return sharp(source)
    .extract({ left: 0, top: 0, width: w, height: cropHeight })
    .resize({ width: Math.min(width, w), kernel: "lanczos3" })
    .jpeg({ quality: CARD_QUALITY[width], mozjpeg: true, chromaSubsampling: width >= 960 ? "4:4:4" : "4:2:0" })
    .toBuffer();
};

/** The details panel is about 400 px wide: this covers it on a screen at 200%. */
export const PAGE_PICTURE_WIDTH = 880;

/** The whole page, smaller. */
export const pagePicture = async (source: Source): Promise<Buffer> =>
  sharp(source).resize({ width: PAGE_PICTURE_WIDTH, withoutEnlargement: true, kernel: "lanczos3" }).jpeg({ quality: 82 }).toBuffer();

const hex = (r: number, g: number, b: number) =>
  "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

type Cluster = { n: number; r: number; g: number; b: number };

const MERGE_DISTANCE = 42;
const MAX_COLORS = 8;
const MIN_SHARE = 0.003;
const ORIGIN_WIDTH = 160;
const ORIGIN_CELL = 8;
const ORIGIN_TOLERANCE = 38;

/**
 * Colours from the screenshot's own pixels: a coarse histogram merged into
 * at most eight clusters, each with its share of the page and the place on
 * the card picture where that colour is densest (so the eyedropper can
 * lift a sample from where the colour really sits).
 */
const clusterColors = async (source: Source): Promise<{ shares: { hex: string; share: number }[]; luminance: number }> => {
  const { data } = await sharp(source).resize({ width: 96 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const bins = new Map<number, Cluster>();
  const total = data.length / 3;
  for (let i = 0; i < data.length; i += 3) {
    const key = ((data[i]! >> 4) << 8) | ((data[i + 1]! >> 4) << 4) | (data[i + 2]! >> 4);
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bin.n++;
    bin.r += data[i]!;
    bin.g += data[i + 1]!;
    bin.b += data[i + 2]!;
    bins.set(key, bin);
  }

  const clusters: Cluster[] = [];
  for (const bin of [...bins.values()].sort((a, b) => b.n - a.n)) {
    const c = [bin.r / bin.n, bin.g / bin.n, bin.b / bin.n] as const;
    let best: Cluster | null = null;
    let bestDistance = Infinity;
    for (const cluster of clusters) {
      const d = Math.hypot(c[0] - cluster.r / cluster.n, c[1] - cluster.g / cluster.n, c[2] - cluster.b / cluster.n);
      if (d < bestDistance) {
        bestDistance = d;
        best = cluster;
      }
    }
    if (best && (bestDistance < MERGE_DISTANCE || clusters.length >= MAX_COLORS)) {
      best.n += bin.n;
      best.r += bin.r;
      best.g += bin.g;
      best.b += bin.b;
    } else {
      clusters.push({ ...bin });
    }
  }
  clusters.sort((a, b) => b.n - a.n);

  let luminance = 0;
  for (const cl of clusters) luminance += ((0.2126 * cl.r + 0.7152 * cl.g + 0.0722 * cl.b) / cl.n / 255) * (cl.n / total);

  const shares = clusters
    .map((cl) => ({ hex: hex(cl.r / cl.n, cl.g / cl.n, cl.b / cl.n), share: +(cl.n / total).toFixed(4) }))
    .filter((c) => c.share >= MIN_SHARE);

  return { shares, luminance };
};

/** Share of the screenshot taken by its most common colour (similar shades merged), 0..1. A blank page is near 1. */
export const topColorShare = async (source: Source): Promise<number> => {
  const { shares } = await clusterColors(source);
  return shares[0]?.share ?? 1;
};

export const derivePalette = async (source: Source): Promise<ColorPalettePayload> => {
  const { shares, luminance } = await clusterColors(source);
  const colors = await locateColors(source, shares);
  const bucket = luminance > 0.62 ? "light" : luminance < 0.38 ? "dark" : "mixed";
  return { colors, buckets: [bucket], meanLuminance: +luminance.toFixed(3) };
};

/** Where on the card picture each colour is densest, as fractions of that picture. */
const locateColors = async (source: Source, shares: { hex: string; share: number }[]): Promise<PaletteColor[]> => {
  if (!shares.length) return [];
  const { width: w, height: h } = await imageSize(source);
  const cropHeight = Math.min(h, Math.round(w * CARD_MAX_RATIO));
  const { data, info } = await sharp(source)
    .extract({ left: 0, top: 0, width: w, height: cropHeight })
    .resize({ width: ORIGIN_WIDTH })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const cols = Math.ceil(W / ORIGIN_CELL);
  const rows = Math.ceil(H / ORIGIN_CELL);

  return shares.map(({ hex: color, share }) => {
    const r = parseInt(color.slice(1, 3), 16);
    const g = parseInt(color.slice(3, 5), 16);
    const b = parseInt(color.slice(5, 7), 16);
    const cells = new Float32Array(cols * rows);
    let sx = 0;
    let sy = 0;
    let n = 0;
    let best = Infinity;
    let bx = 0;
    let by = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 3;
        const d = Math.hypot(data[i]! - r, data[i + 1]! - g, data[i + 2]! - b);
        if (d < best) {
          best = d;
          bx = x;
          by = y;
        }
        if (d < ORIGIN_TOLERANCE) {
          cells[Math.floor(y / ORIGIN_CELL) * cols + Math.floor(x / ORIGIN_CELL)]!++;
          sx += x;
          sy += y;
          n++;
        }
      }
    }
    if (!n) return { hex: color, share, x: +(bx / W).toFixed(3), y: +(by / H).toFixed(3) };

    // among the densest cells, the one nearest the colour's centre of mass
    const cx = sx / n;
    const cy = sy / n;
    let max = 0;
    for (const v of cells) if (v > max) max = v;
    let pick = 0;
    let pickDistance = Infinity;
    for (let k = 0; k < cells.length; k++) {
      if (cells[k]! < max * 0.8) continue;
      const x = (k % cols) * ORIGIN_CELL + ORIGIN_CELL / 2;
      const y = Math.floor(k / cols) * ORIGIN_CELL + ORIGIN_CELL / 2;
      const d = Math.hypot(x - cx, y - cy);
      if (d < pickDistance) {
        pickDistance = d;
        pick = k;
      }
    }
    return {
      hex: color,
      share,
      x: +(((pick % cols) * ORIGIN_CELL + ORIGIN_CELL / 2) / W).toFixed(3),
      y: +Math.min(0.98, (Math.floor(pick / cols) * ORIGIN_CELL + ORIGIN_CELL / 2) / H).toFixed(3),
    };
  });
};
