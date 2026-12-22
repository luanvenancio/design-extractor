/** A link from a browser's "Export bookmarks" file (the Netscape bookmark format every browser writes). */
export interface Bookmark {
  readonly url: string;
  readonly title: string;
  /** Folder names from the top, joined with "/"; empty at the root. */
  readonly folder: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ENTITIES[name]!);

/** The http(s) links of an exported file, with the folder each sits in. */
export const parseBookmarks = (html: string): Bookmark[] => {
  const out: Bookmark[] = [];
  const open: string[] = [];
  let next: string | null = null;
  for (const m of html.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>|<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>|<dl[\s>]|<\/dl>/gi)) {
    const [tag, folder, href, title] = m;
    if (folder !== undefined) next = decode(folder.trim());
    else if (href !== undefined) {
      const url = decode(href);
      if (/^https?:\/\//i.test(url)) out.push({ url, title: decode((title ?? "").trim()), folder: open.filter(Boolean).join("/") });
    } else if (tag.startsWith("</")) open.pop();
    else {
      // the outermost list has no folder name
      open.push(next ?? "");
      next = null;
    }
  }
  return out;
};
