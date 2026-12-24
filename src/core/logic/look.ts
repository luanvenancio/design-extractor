/**
 * How a page is shaped: corner radius, button styles, shadows, the space between blocks, and
 * where its headline and body text are, so they can be shown as the pictures they were.
 * The browser measures (see the harvester); this says what the measurements add up to.
 * Positions are in CSS pixels from the top left of the page.
 */
export type Box = { readonly top: number; readonly left: number; readonly width: number; readonly height: number };

/** How a piece of text is set, as CSS says it: enough to set it again. */
export type TextStyle = {
  readonly font: string;
  readonly size: number;
  readonly weight: string;
  readonly lineHeight: string;
  readonly spacing: string;
  readonly transform: string;
  readonly color: string;
};

/** A headline or a paragraph: where it is, what it says and how it is set. */
export type TextSample = Box & { readonly text?: string; readonly style?: TextStyle; readonly backdrop?: string };

/** A font file the page's text is set in. `file` is where the capture wrote it, `asset` where the library keeps it. */
export type KeptFont = {
  readonly family: string;
  readonly weight: string;
  readonly style: string;
  readonly range?: string;
  readonly file?: string;
  readonly asset?: string;
};

export type RawButton = {
  readonly label?: string;
  readonly style?: TextStyle;
  readonly shadow?: string | null;
  readonly image?: string | null;
  /** The colour behind it, which a see-through button needs. */
  readonly backdrop?: string;
  readonly box: Box;
  readonly radius: number;
  readonly background: string | null;
  readonly color: string;
  readonly border: string | null;
};

export type RawLook = {
  /** One per rounded surface seen; PILL for a fully round end. */
  readonly radii: readonly number[];
  readonly buttons: readonly RawButton[];
  /** One per element that casts one, as CSS writes it. */
  readonly shadows: readonly string[];
  /** Empty vertical space between one piece of content and the next. */
  readonly gaps: readonly number[];
  readonly heading: TextSample | null;
  readonly body: TextSample | null;
  /** Set by readings that keep the text and its styles. */
  readonly styled?: true;
  readonly fonts?: readonly KeptFont[];
};

export type Look = {
  readonly radius: readonly { readonly value: number; readonly count: number }[];
  readonly buttons: readonly (RawButton & { readonly count: number })[];
  readonly shadows: readonly string[];
  readonly fonts?: readonly KeptFont[];
  readonly sectionGap: number | null;
  readonly samples: { readonly heading: TextSample | null; readonly body: TextSample | null };
};

export const PILL = 999;
const KEPT = 3;
/** Smaller gaps are the spacing inside a block, not between blocks. */
const BLOCK_GAP = 48;

/** Distinct values by how often they come, the earliest first among equals. */
const ranked = <T>(items: readonly T[], key: (item: T) => string): { item: T; count: number }[] => {
  const found = new Map<string, { item: T; count: number }>();
  for (const item of items) {
    const entry = found.get(key(item));
    if (entry) entry.count += 1;
    else found.set(key(item), { item, count: 1 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
};

export const summarizeLook = (raw: RawLook): Look => {
  const radii = raw.radii.map(Math.round).filter((r) => r > 0);
  const gaps = raw.gaps.filter((g) => g >= BLOCK_GAP).sort((a, b) => a - b);
  return {
    radius: ranked(radii, String)
      .slice(0, KEPT)
      .map(({ item, count }) => ({ value: item, count })),
    buttons: ranked(raw.buttons, (b) => [b.background, b.color, b.border, Math.round(b.radius), Math.round(b.box.height / 4)].join("|"))
      .slice(0, KEPT)
      .map(({ item, count }) => ({ ...item, count })),
    shadows: ranked(raw.shadows, (s) => s)
      .slice(0, KEPT)
      .map(({ item }) => item),
    sectionGap: gaps.length ? gaps[Math.floor(gaps.length / 2)]! : null,
    samples: { heading: raw.heading, body: raw.body },
    ...(raw.fonts?.length && { fonts: raw.fonts }),
  };
};
