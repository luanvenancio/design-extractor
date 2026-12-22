/**
 * Deterministic stand-in for a real text embedding model (MiniLM/CLIP).
 * It's a normalized bag-of-words over a small, fixed design vocabulary —
 * on purpose, not a shortcut: this eval bench exists to catch ranking and
 * indexing regressions, and it needs to give the exact same number every
 * run. A real model is nondeterministic-ish (version drift, hardware
 * differences) and slow to load; swapping this for TransformersAIAdapter
 * is a one-function change (see specs/nucleo-do-produto/04-avaliacao.md)
 * that does NOT require touching fixtures.ts, queries.ts, or run-eval.ts.
 */
export const VOCAB = [
  "minimalist",
  "maximalist",
  "dark",
  "light",
  "serif",
  "sans-serif",
  "editorial",
  "corporate",
  "playful",
  "brutalist",
  "dense",
  "spacious",
  "grid",
  "asymmetric",
  "dashboard",
  "landing",
  "portfolio",
  "ecommerce",
  "checkout",
  "pricing",
  "blog",
  "onboarding",
  "empty-state",
  "form",
  "animation",
  "illustration",
  "photography",
  "gradient",
  "monochrome",
  "colorful",
  "saas",
  "startup",
  "enterprise",
  "dense-data",
  "whitespace",
  "bold",
  "elegant",
  "friendly",
  "technical",
  "warm",
  "retro",
  "futuristic",
  "handmade",
  "clean",
] as const;

export type VocabWord = (typeof VOCAB)[number];

export const embed = (words: readonly string[]): number[] => {
  const vector = new Array(VOCAB.length).fill(0);
  for (const word of words) {
    const index = VOCAB.indexOf(word as VocabWord);
    if (index >= 0) vector[index] += 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
  return norm === 0 ? vector : vector.map((v) => v / norm);
};

/** Splits free-text into whatever vocabulary words it happens to contain. */
export const tokensInVocab = (text: string): string[] => {
  const words = text.toLowerCase().match(/[a-z-]+/g) ?? [];
  return words.filter((w) => (VOCAB as readonly string[]).includes(w));
};
