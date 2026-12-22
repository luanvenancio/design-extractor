import type { PageType } from "../domain/capture";
import type { SignalProfile } from "../domain/types";

export type PageTypeInput = {
  readonly url: string;
  readonly title: string;
  readonly seoDescription: string | null;
  readonly signals: SignalProfile;
};

const DOCS_PATH = /\/(docs?|documentation|reference|api|guide|guides|manual|learn)(\/|$)/i;
const DOCS_HOST = /^(docs|developer|developers|help|support|wiki)\./i;
const EDITORIAL_PATH = /\/(wiki|blog|news|article|articles|posts?|stories|story|magazine|world|opinion)(\/|$)/i;
const PORTFOLIO_PATH = /\/(portfolio|work|projects|case-studies)(\/|$)/i;
const PORTFOLIO_WORDS = /portfolio|designer|design studio|photographer|illustrator|creative studio|case stud|selected work|showcase|inspiration/i;
const SAAS_WORDS = /platform|software|saas|\bapi\b|developers?|teams?|workflow|automation|cloud|\bai\b|start (for )?free|get started|sign up|pricing|collaborat|dashboard|analytics|integrat|infrastructure|workspace|enterprise|deploy/gi;

/** How many different signals of each kind a page needs before it is named; below this it stays unclassified. */
const MIN_SCORE = 2;

/**
 * A rule-based guess at what kind of page this is, from the address, the
 * words in its title and description, and a few counts from the page.
 * It is approximate by design: it names the types the canvas groups by and
 * leaves everything it cannot tell as "other" rather than guessing. A model
 * can replace it later as a new producer version.
 */
export const classifyPageType = ({ url, title, seoDescription, signals }: PageTypeInput): PageType => {
  const hints = signals.hints;
  if (!hints) return "other";

  let host = "";
  let path = "";
  try {
    const parsed = new URL(url);
    host = parsed.hostname;
    path = parsed.pathname;
  } catch {
    // an unparsable address contributes no host or path evidence
  }
  const text = `${title} ${seoDescription ?? ""}`;
  const interactivity = signals.nodeCount > 0 ? signals.interactiveElements / signals.nodeCount : 0;
  const saasWords = new Set((text.match(SAAS_WORDS) ?? []).map((w) => w.toLowerCase())).size;

  const scores: Record<Exclude<PageType, "other">, number> = {
    docs: (DOCS_HOST.test(host) ? 3 : 0) + (DOCS_PATH.test(path) ? 3 : 0) + (hints.codeBlocks >= 3 ? 2 : hints.codeBlocks >= 1 ? 1 : 0),
    ecommerce: (hints.cartControls >= 1 ? 3 : 0) + (hints.priceMatches >= 3 ? 2 : 0) + (hints.priceMatches >= 8 ? 2 : 0),
    editorial: (EDITORIAL_PATH.test(path) ? 3 : 0) + (hints.articles >= 3 ? 2 : hints.articles >= 1 ? 1 : 0) + (hints.words >= 2500 ? 2 : hints.words >= 1000 ? 1 : 0),
    portfolio: (PORTFOLIO_WORDS.test(text) ? 3 : 0) + (PORTFOLIO_PATH.test(path) ? 2 : 0),
    apps: (interactivity > 0.12 ? 1 : 0) + (signals.typographyRatio <= 1.5 ? 1 : 0) + (hints.forms >= 1 && hints.words < 400 ? 1 : 0),
    saas: Math.min(saasWords, 3) + (signals.typographyRatio > 2.2 ? 1 : 0),
    // the weakest claim: pictures and some words that nothing else explains
    brand: (hints.images >= 4 ? 1 : 0) + (hints.words >= 150 ? 1 : 0),
  };

  // earlier entries win a tie: the more specific type beats the broader one
  const order = ["docs", "ecommerce", "editorial", "portfolio", "apps", "saas", "brand"] as const;
  let best: (typeof order)[number] | null = null;
  for (const type of order) if (scores[type] >= MIN_SCORE && (best === null || scores[type] > scores[best])) best = type;
  return best ?? "other";
};
