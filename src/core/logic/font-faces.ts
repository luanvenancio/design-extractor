/** The fonts a stylesheet declares, so that the ones a page's text uses can be kept with its capture. */
export type FontFaceRule = {
  readonly family: string;
  readonly weight: string;
  readonly style: string;
  readonly range?: string;
  readonly url: string;
};

const bare = (value: string) => value.trim().replace(/^["']|["']$/g, "");

export const namesIn = (list: string): string[] => list.split(",").map((n) => bare(n).toLowerCase());

export const facesIn = (css: string, sheetUrl: string): FontFaceRule[] =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].flatMap(([, block]) => {
    // the last src wins, and its value may hold ";" inside a data: address
    const read = (name: string) => [...block!.matchAll(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*((?:url\\([^)]*\\)|[^;])+)`, "gi"))].at(-1)?.[1]?.trim();
    const sources = [...(read("src") ?? "").matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)(?:\s*format\(\s*["']?([^"')]+))?/g)];
    const source = sources.find((s) => /woff2/i.test(s[2] ?? s[1]!)) ?? sources[0];
    const family = bare(read("font-family") ?? "");
    if (!family || !source || !URL.canParse(source[1]!, sheetUrl)) return [];
    const range = read("unicode-range");
    return [{ family, weight: read("font-weight") ?? "normal", style: read("font-style") ?? "normal", ...(range && { range }), url: new URL(source[1]!, sheetUrl).href }];
  });
