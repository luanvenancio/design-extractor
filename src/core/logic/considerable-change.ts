import type { CaptureStatus, PageType } from "@core/domain/capture";

/**
 * When is a new capture of an address worth keeping as another version?
 * Only when it differs considerably from the newest version stored. Everything tunable is here.
 */
export const CONSIDERABLE = {
  /** The page got this much taller or shorter (share of the taller one). Pages grow a little between visits; 10 percent is a real change. */
  pageHeightShare: 0.1,
  /** The content column got this much wider or narrower (share of the wider one). A few pixels is rounding, not a redesign. */
  contentWidthShare: 0.02,
  /** A palette colour counts only if it covers at least this share of the screenshot. Below it, colours come and go with the pixel sampling. */
  paletteShare: 0.05,
  /** Two colours closer than this (Euclidean distance in RGB, 0 to 441) are the same colour. Two captures of one unchanged page differ by a few units. */
  colourDistance: 28,
  /**
   * Cosine of the two image vectors (SigLIP, the top of the screenshot) below which the pages look different.
   * Calibrated on data-dev, 25 Oct 2026: 14 captures of notion.com, a page with a changing headline, never went below 0.968;
   * different addresses that are not identical pages never went above 0.80; there is no pair between 0.85 and 0.99.
   * Real changes of one address were 0.61 and 0.40. 0.93 sits in the empty stretch.
   */
  visualCosine: 0.93,
} as const;

export interface VersionFacts {
  readonly contentHash: string;
  readonly status: CaptureStatus;
  readonly pageType: PageType | null;
  /** How much this version was able to read of the page: see readingOf. */
  readonly reading: number;
  readonly headingFont: string | null;
  readonly bodyFont: string | null;
  readonly pageHeight: number | null;
  readonly contentWidth: number | null;
  readonly palette: readonly { readonly hex: string; readonly share: number }[];
  /** Unit-length image vector; absent when the model was not available. */
  readonly embedding: readonly number[] | null;
}

/** One point for fonts and colours read from the visible text, one for the page's sections, one for its shape, one for the styles of its text, one for its font files. */
export const readingOf = (signals: { readonly bodySize?: number; readonly sectionCount?: number; readonly lookRead?: true; readonly lookStyled?: true; readonly lookFonts?: true } | null): number =>
  Number(signals?.bodySize !== undefined) + Number(signals?.sectionCount !== undefined) + Number(signals?.lookRead === true) + Number(signals?.lookStyled === true) + Number(signals?.lookFonts === true);

export interface Verdict {
  readonly considerable: boolean;
  /** What made it count, in words for the log. Empty when it did not. */
  readonly reasons: readonly string[];
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const distance = (a: string, b: string) => {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
};

export const cosine = (a: readonly number[], b: readonly number[]): number => {
  let dot = 0;
  let x = 0;
  let y = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    x += a[i]! * a[i]!;
    y += b[i]! * b[i]!;
  }
  return dot / Math.sqrt(x * y || 1);
};

/** Colours with a real share in `from` that have no counterpart anywhere in `to`. */
const missing = (from: VersionFacts["palette"], to: VersionFacts["palette"]) =>
  from.filter((c) => c.share >= CONSIDERABLE.paletteShare && !to.some((o) => distance(c.hex, o.hex) < CONSIDERABLE.colourDistance));

const relative = (a: number, b: number) => Math.abs(a - b) / Math.max(a, b, 1);

/** `next` against the newest stored version. The first capture of an address never gets here: it is always kept. */
export const judge = (previous: VersionFacts, next: VersionFacts): Verdict => {
  // a fuller reading is worth keeping even of an unchanged page: it is how old captures get what they lack
  const fuller = next.reading > previous.reading;
  if (previous.contentHash === next.contentHash && !fuller) return { considerable: false, reasons: [] };
  const reasons: string[] = fuller ? ["read more fully than the stored version"] : [];
  if (previous.status !== next.status) reasons.push(`status ${previous.status} -> ${next.status}`);
  if (previous.pageType !== next.pageType) reasons.push(`page type ${previous.pageType} -> ${next.pageType}`);
  if (previous.headingFont !== next.headingFont) reasons.push(`heading font ${previous.headingFont} -> ${next.headingFont}`);
  if (previous.bodyFont !== next.bodyFont) reasons.push(`body font ${previous.bodyFont} -> ${next.bodyFont}`);
  if (previous.pageHeight !== null && next.pageHeight !== null && relative(previous.pageHeight, next.pageHeight) > CONSIDERABLE.pageHeightShare) {
    reasons.push(`page height ${previous.pageHeight} -> ${next.pageHeight}`);
  }
  if (previous.contentWidth !== next.contentWidth && (previous.contentWidth === null || next.contentWidth === null || relative(previous.contentWidth, next.contentWidth) > CONSIDERABLE.contentWidthShare)) {
    reasons.push(`content width ${previous.contentWidth} -> ${next.contentWidth}`);
  }
  const gone = missing(previous.palette, next.palette);
  const came = missing(next.palette, previous.palette);
  if (gone.length || came.length) reasons.push(`palette: ${came.length} new, ${gone.length} gone`);
  if (previous.embedding && next.embedding) {
    const c = cosine(previous.embedding, next.embedding);
    if (c < CONSIDERABLE.visualCosine) reasons.push(`screenshots differ (cosine ${c.toFixed(3)})`);
  }
  return { considerable: reasons.length > 0, reasons };
};
