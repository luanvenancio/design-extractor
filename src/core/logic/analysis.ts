import type { SignalProfile } from "../domain/types";
import { fontName } from "./signals";

const isDark = (rgb: string) => {
  const [r = 255, g = 255, b = 255] = (rgb.match(/\d+/g) ?? []).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 110;
};

/**
 * What the text search by meaning is made of: what the page says about itself and
 * what was measured. No adjectives: ones guessed from node counts ("enterprise-grade")
 * made unrelated sites read alike.
 */
export function synthesizeDesignDescription(signals: SignalProfile, title: string, seoDescription: string | null = null): string {
  const parts = [`Website titled "${title}".`];
  if (seoDescription) parts.push(seoDescription.trim());
  // colours of older captures came from <body> and are often not the page's
  const background = signals.bodySize === undefined ? undefined : signals.dominantColors[0];
  if (background) parts.push(isDark(background) ? "Dark page." : "Light page.");
  const heading = signals.headingFont.family;
  const body = signals.bodyFont.family;
  if (heading) parts.push(`Headings in ${fontName(heading)}.`);
  if (body) parts.push(`Body text in ${fontName(body)}.`);
  if (signals.headingSize && signals.typographyRatio >= 3) parts.push("Very large headline.");
  return parts.join(" ");
}
