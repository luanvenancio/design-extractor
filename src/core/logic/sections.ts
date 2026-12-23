/**
 * A page as the parts a visitor sees one after another, so a search can answer with
 * the part and not the whole site. Positions are in CSS pixels from the top of the page.
 */
export type RawSection = { readonly top: number; readonly height: number; readonly text: string };
/** Only what position alone says for certain. */
export type SectionKind = "hero" | "footer" | null;
export type Section = RawSection & { readonly kind: SectionKind };

const MIN_HEIGHT = 120;
const MAX_HEIGHT = 1600;
/** Shorter than this and with words in it: a heading cut from what it introduces. */
const HEADING_STRIP = 340;
const MAX_TEXT = 3000;

export const shapeSections = (raw: readonly RawSection[], pageHeight: number): Section[] => {
  const found = [...raw].sort((a, b) => a.top - b.top);
  for (let i = found.length - 2; i >= 0; i--) {
    const head = found[i]!;
    const next = found[i + 1]!;
    const height = next.top + next.height - head.top;
    if (head.height < HEADING_STRIP && head.text && next.top - (head.top + head.height) < 200 && height <= MAX_HEIGHT) {
      found.splice(i, 2, { top: head.top, height, text: `${head.text} ${next.text}`.slice(0, MAX_TEXT) });
    }
  }
  const said = new Set<string>();
  const kept: RawSection[] = [];
  for (const s of found) {
    const top = Math.max(0, Math.round(s.top));
    const height = Math.min(Math.round(s.height), MAX_HEIGHT, pageHeight - top);
    if (height < MIN_HEIGHT || (s.text.length > 80 && said.has(s.text))) continue;
    said.add(s.text);
    kept.push({ top, height, text: s.text.slice(0, MAX_TEXT) });
  }
  const hero = kept.findIndex((s) => s.top < 400 && s.height >= 300);
  return kept.map((s, i) => ({
    ...s,
    kind: i === hero ? "hero" : i === kept.length - 1 && i > 0 && s.top + s.height >= pageHeight - 100 ? "footer" : null,
  }));
};

export type SearchableSection = { readonly text: string; readonly kind: SectionKind; readonly picture: readonly number[] | null; readonly words: readonly number[] | null };
export type QueryVectors = { readonly picture: readonly number[] | null; readonly words: readonly number[] | null };

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((n, v, i) => n + v * b[i]!, 0);

/** Points by place in one ordering, best first; no score, no points. */
const points = (scores: readonly (number | null)[]) => {
  const out = new Array<number>(scores.length).fill(0);
  scores
    .flatMap((score, i) => (score === null ? [] : [{ score, i }]))
    .sort((a, b) => b.score - a.score)
    .forEach(({ i }, rank) => (out[i] = 1 / (10 + rank)));
  return out;
};

/** The sections that answer a search, best first, as indexes into what was given. */
export const rankSections = (q: string, sections: readonly SearchableSection[], query: QueryVectors): number[] => {
  const terms = q.toLowerCase().split(/\W+/).filter((t) => t.length > 2);
  const byTerms = points(
    sections.map((s) => {
      const text = `${s.text} ${s.kind ?? ""}`.toLowerCase();
      return terms.filter((t) => text.includes(t)).length || null;
    }),
  );
  const byKind = points(sections.map((s) => (s.kind && terms.includes(s.kind) ? 1 : null)));
  const byPicture = points(sections.map((s) => (query.picture && s.picture ? dot(query.picture, s.picture) : null)));
  const byMeaning = points(sections.map((s) => (query.words && s.words ? dot(query.words, s.words) : null)));
  return sections
    .map((_, i) => ({ i, score: 2 * byPicture[i]! + byMeaning[i]! + byTerms[i]! + 2 * byKind[i]! }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.i);
};

/** Words that are in every page and so say nothing about a section. */
const FILLER = new Set(["the", "and", "for", "with", "our", "your", "of", "on", "in", "an"]);
/**
 * How close is close enough, for the two models. Measured on 100 sections of 12 sites (Dec 2026):
 * searches for things that are not there stayed under both. Rough; there is no clean line between right and wrong.
 */
const CLOSE_TEXT = 0.35;
const CLOSE_PICTURE = 0.095;

/** Whether a section is good enough to stand for its site: ranking orders everything, this says what counts. */
export const answersSearch = (q: string, section: SearchableSection, query: QueryVectors): boolean => {
  const terms = q.toLowerCase().split(/\W+/).filter((t) => t.length > 1 && !FILLER.has(t));
  const said = new Set(`${section.text} ${section.kind ?? ""}`.toLowerCase().split(/\W+/));
  if (terms.length && terms.filter((t) => said.has(t)).length >= (terms.length * 2) / 3) return true;
  if (query.words && section.words && dot(query.words, section.words) >= CLOSE_TEXT) return true;
  return !!query.picture && !!section.picture && dot(query.picture, section.picture) >= CLOSE_PICTURE;
};
