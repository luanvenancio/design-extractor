/**
 * "Send to AI": what a capture is turned into when it is the base for what an AI builds.
 * Plain text made from the stored record, so it can be read and corrected before it is
 * pasted. The details panel and the MCP server both ask the API for these texts, so there
 * is one wording.
 *
 * The roles given to colours (background, text, accent) are guesses from share and
 * vividness, and every text says so.
 */
import type { CaptureDetail } from "@infra/sqlite/library-queries";

export type Purpose = "build" | "discuss";
export type TokenFormat = "css" | "tailwind";

const SCREEN = 1080;
const n = (v: number) => Math.round(v).toLocaleString("en-US");
const pct = (share: number) => `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
const day = (t: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(t);
const clear = (v: string | undefined) => !v || /rgba\(0, 0, 0, 0\)|transparent/.test(v);
/** The page's own background and text colour. Older captures read them from <body>, too often wrong to pass on. */
const declaredColors = (s: CaptureDetail["signals"]) => (s?.bodySize === undefined ? [] : s.dominantColors);
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};
export const titleOf = (c: CaptureDetail) => c.title || host(c.url);

const toHex = (css: string) => {
  const m = css.match(/\d+(\.\d+)?/g);
  return m && m.length >= 3 ? "#" + m.slice(0, 3).map((v) => Math.round(+v).toString(16).padStart(2, "0")).join("") : css;
};
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
// How far a colour is from gray. (Not HSL saturation: that calls a pale tint as vivid as a pure hue.)
const vividness = (hex: string) => Math.max(...channels(hex)) - Math.min(...channels(hex));
const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const colorsOf = (c: CaptureDetail) => c.palette?.colors ?? [];

/** The few roles that can be guessed honestly. Anything more would be invention. */
export const roles = (c: CaptureDetail) => {
  const colors = colorsOf(c);
  const first = colors[0];
  if (!first) return null;
  const [cssBg, cssText] = declaredColors(c.signals);
  const background = first.hex;
  // the text colour the page declares, or failing that the palette colour furthest from the background
  const foreground = !clear(cssText)
    ? toHex(cssText!)
    : [...colors].sort((a, b) => Math.abs(luminance(b.hex) - luminance(background)) - Math.abs(luminance(a.hex) - luminance(background)))[0]!.hex;
  const accent =
    colors
      .slice(1)
      .filter((p) => vividness(p.hex) >= 0.25 && p.hex !== foreground)
      .sort((a, b) => vividness(b.hex) * Math.sqrt(b.share) - vividness(a.hex) * Math.sqrt(a.share))[0] ?? null;
  return {
    background: { hex: background, why: `${pct(first.share)} of the screenshot` },
    foreground: { hex: foreground, why: !clear(cssText) ? "the colour of most of the page's text" : "the palette colour furthest from the background" },
    accent: accent && { hex: accent.hex, why: `the most vivid colour, ${pct(accent.share)} of the screenshot` },
    declaredBackground: clear(cssBg) ? null : toHex(cssBg!),
  };
};

const facts = (c: CaptureDetail) => {
  const s = c.signals;
  const screens = s ? s.pageHeight / SCREEN : 0;
  const width = s?.mainContentWidth || null;
  const share = width ? Math.min(1, width / Math.max(c.screenshot.width / c.screenshot.scale, 1)) : 0;
  const gaps = [
    ...(c.status === "blocked" ? ["The site blocked the capture, so this is its block page and not the site."] : []),
    ...c.reasons.filter((r) => r.code !== "no_h1").map((r) => r.text + "."),
    ...(s && !s.headingFont.family ? ["No main heading was found, so the heading font and size ratio are unknown."] : []),
  ];
  return { s, screens, width, share, gaps };
};

/** How the page is shaped, one line each; empty on captures made before it was measured. */
const shape = (c: CaptureDetail) => {
  const look = c.look;
  if (!look) return [];
  const radius = (v: number) => (v >= 999 ? "fully round" : `${v} px`);
  return [
    ...(look.radius.length ? [`Corner radius: ${look.radius.map((r) => radius(r.value)).join(", ")} (most used first).`] : []),
    ...look.buttons.map(
      (b) => `Button: ${b.background ? toHex(b.background) : "no"} fill, ${toHex(b.color)} text, ${b.border ? `${toHex(b.border)} border, ` : ""}radius ${radius(b.radius)}, ${b.box.height} px tall.`,
    ),
    ...(look.shadows.length ? [`Shadows: ${look.shadows.join(" | ")}`] : ["Shadows: none."]),
    ...(look.sectionGap ? [`Space between blocks: about ${look.sectionGap} px.`] : []),
  ];
};

/** The prompt: a short brief a person can read, edit and paste. */
export const prompt = (c: CaptureDetail, purpose: Purpose, extra = "") => {
  const { s, screens, width, share, gaps } = facts(c);
  const r = roles(c);
  const role = (hex: string) => (hex === r?.background.hex ? "  background" : hex === r?.accent?.hex ? "  accent" : hex === r?.foreground.hex ? "  text" : "");
  const declared = s ? [r?.declaredBackground && `background ${r.declaredBackground}`, !clear(declaredColors(s)[1]) && `text ${toHex(declaredColors(s)[1]!)}`].filter(Boolean) : [];
  return [
    purpose === "build"
      ? "Build what I describe at the end in the visual style of the page below. Match its palette, type and proportions. Do not copy its content, logo or images."
      : "Below is the design of a web page, as measured from a capture of it. I want to discuss it: what the design is doing, what works, and what I could borrow.",
    "",
    `Reference: ${titleOf(c)}`,
    c.url,
    "Screenshot: attached separately (the top of the page, 1,280 px wide).",
    "",
    ...(colorsOf(c).length ? ["Palette, by share of the screenshot:", ...colorsOf(c).map((p) => `- ${p.hex}  ${pct(p.share)}${role(p.hex)}`)] : []),
    ...(declared.length ? [`Behind and in most of the page's text: ${declared.join(", ")}.`] : []),
    "",
    "Type:",
    ...(s?.headingFont.family ? [`- Headings: ${s.headingFont.family}${s.headingFont.weight ? `, weight ${s.headingFont.weight}` : ""}, about ${s.typographyRatio}× the body size`] : []),
    ...(s?.bodyFont.family ? [`- Body: ${s.bodyFont.family}${s.bodyFont.weight ? `, weight ${s.bodyFont.weight}` : ""}`] : []),
    "",
    "Page:",
    ...(s ? [`- ${n(s.pageHeight)} px tall${screens >= 1.5 ? `, ${screens.toFixed(1)} screens at 1,280 × 1,080` : ""}`] : []),
    ...(width ? [`- Content is ${n(width)} px wide${share >= 0.99 ? ", the full window" : `, ${Math.round(share * 100)}% of the window`}`] : []),
    ...(shape(c).length ? ["", "Shape:", ...shape(c).map((l) => `- ${l}`)] : []),
    ...(c.tags.length ? ["", `Style: ${c.tags.join(", ")}.`] : []),
    ...(gaps.length ? ["", "What this capture is missing:", ...gaps.map((g) => `- ${g}`)] : []),
    "",
    "The roles marked next to colours (background, text, accent) are guesses from their share and vividness. Trust the screenshot over them.",
    ...(extra ? ["", extra] : []),
    "",
    purpose === "build" ? "What I want to build:" : "What I want to know:",
    "",
  ].join("\n");
};

const tokenLines = (c: CaptureDetail) => {
  const s = c.signals;
  const { width } = facts(c);
  const r = roles(c);
  const font = (f: string | null) => (f ? `"${f}", ${/serif|times|georgia/i.test(f) && !/sans/i.test(f) ? "serif" : "sans-serif"}` : null);
  const out: [string, string, string][] = [];
  if (r) {
    out.push(["--color-background", r.background.hex, r.background.why], ["--color-foreground", r.foreground.hex, r.foreground.why]);
    if (r.accent) out.push(["--color-accent", r.accent.hex, r.accent.why]);
  }
  colorsOf(c).forEach((p, i) => out.push([`--color-palette-${i + 1}`, p.hex, `${pct(p.share)} of the screenshot`]));
  const h = font(s?.headingFont.family ?? null);
  const b = font(s?.bodyFont.family ?? null);
  if (h) out.push(["--font-heading", h, s!.headingFont.weight ? `weight ${s!.headingFont.weight}` : "weight not detected"]);
  if (b) out.push(["--font-body", b, s!.bodyFont.weight ? `weight ${s!.bodyFont.weight}` : "weight not detected"]);
  if (h && s!.headingFont.weight) out.push(["--font-weight-heading", String(s!.headingFont.weight), ""]);
  if (b && s!.bodyFont.weight) out.push(["--font-weight-body", String(s!.bodyFont.weight), ""]);
  if (h) out.push(["--heading-scale", String(s!.typographyRatio), "main heading size, in body sizes"]);
  if (width) out.push(["--content-width", `${width}px`, "in a 1,280 px window"]);
  return out;
};

export const tokens = (c: CaptureDetail, format: TokenFormat) => {
  const lines = tokenLines(c);
  const pad = Math.max(0, ...lines.map(([k, v]) => k.length + v.length)) + 3;
  const body = lines.map(([k, v, why]) => (`  ${k}: ${v};`.padEnd(pad + 4) + (why ? `/* ${why} */` : "")).trimEnd());
  const source = `From ${c.url}, captured ${day(c.capturedAt)} by Design Extractor.\n   Colour roles are guessed from share and vividness; check them against the screenshot.`;
  return [`/* ${source} */`, format === "tailwind" ? "@theme {" : ":root {", ...body, "}", ""].join("\n");
};

/** A style guide a coding agent can keep in the repository and follow. */
export const designMd = (c: CaptureDetail, withTokens = false) => {
  const { s, screens, width, share, gaps } = facts(c);
  const r = roles(c);
  return [
    `# Design reference: ${host(c.url)}`,
    "",
    titleOf(c),
    `Measured from ${c.url}, captured ${day(c.capturedAt)} by Design Extractor. Use it for palette, type and proportions. Do not copy the page's content, logo or images.`,
    "",
    ...(r
      ? [
          "## Colours",
          "",
          "| Role | Value | Why |",
          "| --- | --- | --- |",
          `| Background | \`${r.background.hex}\` | ${r.background.why} |`,
          `| Text | \`${r.foreground.hex}\` | ${r.foreground.why} |`,
          ...(r.accent ? [`| Accent | \`${r.accent.hex}\` | ${r.accent.why} |`] : []),
          "",
          "Roles are guesses. The full palette, by share of the screenshot:",
          "",
          ...colorsOf(c).map((p) => `- \`${p.hex}\` ${pct(p.share)}`),
          "",
        ]
      : []),
    "## Type",
    "",
    ...(s?.headingFont.family ? [`- Headings: ${s.headingFont.family}${s.headingFont.weight ? `, weight ${s.headingFont.weight}` : ""}. The main heading is about ${s.typographyRatio}× the body size.`] : ["- Headings: not detected."]),
    ...(s?.bodyFont.family ? [`- Body: ${s.bodyFont.family}${s.bodyFont.weight ? `, weight ${s.bodyFont.weight}` : ""}.`] : []),
    "",
    "## Page",
    "",
    ...(s ? [`- ${n(s.pageHeight)} px tall${screens >= 1.5 ? ` (${screens.toFixed(1)} screens at 1,280 × 1,080)` : ""}.`] : []),
    ...(width ? [`- Content is ${n(width)} px wide${share >= 0.99 ? ", the full window" : `, ${Math.round(share * 100)}% of the window`}.`] : []),
    ...(c.tags.length ? [`- Style: ${c.tags.join(", ")}.`] : []),
    ...(shape(c).length ? ["", "## Shape", "", ...shape(c).map((l) => `- ${l}`)] : []),
    ...(gaps.length ? ["", "## What this capture is missing", "", ...gaps.map((g) => `- ${g}`)] : []),
    ...(withTokens ? ["", "## Tokens", "", "```css", tokens(c, "css").trimEnd(), "```"] : []),
    "",
  ].join("\n");
};

/** The record itself, as JSON. */
export const record = (c: CaptureDetail) =>
  JSON.stringify(
    {
      url: c.url,
      title: titleOf(c),
      capturedAt: new Date(c.capturedAt).toISOString(),
      status: c.status,
      gaps: c.reasons.map((r) => r.code),
      palette: colorsOf(c),
      declared: declaredColors(c.signals).length ? { background: declaredColors(c.signals)[0], text: declaredColors(c.signals)[1] } : null,
      fonts: c.signals ? { heading: c.signals.headingFont, body: c.signals.bodyFont, headingScale: c.signals.typographyRatio } : null,
      page: c.signals ? { height: c.signals.pageHeight, contentWidth: c.signals.mainContentWidth, screenshot: c.screenshot } : null,
      tags: c.tags,
      shape: c.look,
      guessedRoles: roles(c),
    },
    null,
    2,
  ) + "\n";

/** The one text that is sent: the brief, with the design tokens inside it when asked for. */
export const base = (c: CaptureDetail, purpose: Purpose, tokensIn: TokenFormat | "none") =>
  tokensIn === "none"
    ? prompt(c, purpose)
    : prompt(c, purpose, [tokensIn === "tailwind" ? "The same values as a Tailwind theme:" : "The same values as CSS variables:", "```css", tokens(c, tokensIn).trimEnd(), "```"].join("\n"));
