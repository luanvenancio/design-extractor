const STOP_WORDS = new Set(
  "a an and the of with in on for to sites site pages page website websites that theme themes design designs".split(" "),
);

/**
 * Turns what a person typed into an FTS5 MATCH expression: each word is a
 * quoted prefix term, joined with OR, so punctuation can never be read as
 * FTS syntax. Returns null when nothing searchable is left.
 */
export const toFtsQuery = (text: string): string | null => {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !STOP_WORDS.has(w));
  if (!words.length) return null;
  return [...new Set(words)].map((w) => `"${w}"*`).join(" OR ");
};
