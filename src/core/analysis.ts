import type { SignalProfile } from "../domain/types";

export function synthesizeDesignDescription(
  signals: SignalProfile,
  title: string
): string {
  const traits: string[] = [];

  if (signals.domDepth > 15 && signals.nodeCount > 1500) {
    traits.push("complex structure");
    traits.push("enterprise-grade layout");
  } else if (signals.domDepth < 8) {
    traits.push("minimalist structure");
    traits.push("lightweight");
  } else {
    traits.push("balanced layout");
  }

  if (signals.typographyRatio > 2.2) {
    traits.push("editorial typography");
    traits.push("expressive design");
  } else if (signals.typographyRatio < 1.4) {
    traits.push("functional typography");
    traits.push("dashboard-like interface");
    traits.push("information dense");
  }

  const interactivityScore = signals.interactiveElements / signals.nodeCount;
  if (interactivityScore > 0.1) {
    traits.push("highly interactive");
    traits.push("application-like experience");
  } else {
    traits.push("content-focused");
    traits.push("read-only experience");
  }

  const colorDesc = `Dominant colors: ${signals.dominantColors.join(", ")}`;

  return `Website titled "${title}". Features: ${traits.join(
    ", "
  )}. ${colorDesc}.`;
}
