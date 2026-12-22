export interface EvalQuery {
  readonly id: string;
  readonly text: string;
  /** Fixture ids that count as a correct top-5 hit for this query. */
  readonly expected: readonly string[];
  /** Set for queries expected to fail given known, documented gaps — see 00-sessao.md. */
  readonly knownGap?: string;
}

/**
 * 20 reference queries. Most mirror how someone actually describes design
 * inspiration ("dark minimalist saas landing"), a few are deliberately the
 * hard, component/emotion-level kind ("checkout with a clean stepper")
 * that specs/nucleo-do-produto/00-sessao.md already flagged as an
 * unsolved gap at this granularity — they're kept IN the bench, expected
 * to fail, so a future fix has a number to move instead of a vibe.
 */
export const QUERIES: readonly EvalQuery[] = [
  { id: "q01", text: "dark minimalist saas landing", expected: ["dark-saas-serif"] },
  { id: "q02", text: "light corporate saas landing", expected: ["light-saas-sans"] },
  {
    id: "q03",
    text: "checkout flow with a clean stepper",
    expected: ["ecommerce-checkout-stepper"],
    knownGap:
      "ecommerce-checkout-plain is an intentional decoy with identical tags/description (see fixtures.ts) — " +
      "today's signals cannot distinguish 'has a stepper' from 'doesn't'; a hit here is a tie broken by " +
      "insertion order, not a real match",
  },
  { id: "q04", text: "ecommerce product grid with photography", expected: ["ecommerce-product-page"] },
  { id: "q05", text: "minimalist portfolio grid with whitespace", expected: ["portfolio-minimalist-grid"] },
  {
    id: "q06",
    text: "colorful maximalist illustrated portfolio",
    expected: ["portfolio-maximalist-illustration"],
  },
  { id: "q07", text: "dense technical monochrome dashboard", expected: ["dashboard-dense-data", "saas-dashboard-dark"] },
  { id: "q08", text: "editorial serif blog, elegant", expected: ["blog-editorial-serif"] },
  { id: "q09", text: "technical clean blog sans-serif", expected: ["blog-tech-sans"] },
  { id: "q10", text: "playful warm onboarding with illustration", expected: ["onboarding-playful"] },
  { id: "q11", text: "corporate clean technical onboarding", expected: ["onboarding-corporate"] },
  {
    id: "q12",
    text: "an empty state that isn't sad, friendly illustration",
    expected: ["empty-state-friendly"],
    knownGap: "'isn't sad' is an emotional read with no corresponding signal — hit here rides on 'friendly'+'illustration' alone",
  },
  { id: "q13", text: "plain minimalist empty state", expected: ["empty-state-plain"] },
  { id: "q14", text: "clean minimalist saas pricing page", expected: ["pricing-page-clean"] },
  { id: "q15", text: "dense corporate technical pricing page", expected: ["pricing-page-dense"] },
  { id: "q16", text: "bold brutalist monochrome landing", expected: ["landing-brutalist"] },
  { id: "q17", text: "colorful playful startup gradient landing", expected: ["landing-gradient-startup"] },
  { id: "q18", text: "spacious minimalist clean form", expected: ["form-minimal"] },
  { id: "q19", text: "dense enterprise technical form", expected: ["form-dense-enterprise"] },
  { id: "q20", text: "dark elegant monochrome photography portfolio", expected: ["dark-portfolio-photography"] },
] as const;
