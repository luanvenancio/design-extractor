import { readFile } from "fs/promises";
import { parseBookmarks } from "@core/logic/bookmarks";
import { normalizeUrl } from "@core/logic/url";

// usage: bun run import <bookmarks.html>                      lists the folders; captures nothing
//        bun run import <bookmarks.html> --folder "Design"    captures that folder and the ones inside it
//        bun run import <bookmarks.html> --all                captures everything
// The server must be running (LIBRARY_URL, default http://localhost:3000). Addresses already saved are skipped.
const [file, ...rest] = process.argv.slice(2);
if (!file) {
  console.error('Give the exported file: bun run import <bookmarks.html> [--folder "Name" | --all]');
  process.exit(1);
}
const all = rest.includes("--all");
const folder = rest.includes("--folder") ? rest[rest.indexOf("--folder") + 1] : undefined;
const links = parseBookmarks(await readFile(file, "utf8"));

if (!all && !folder) {
  const counts = new Map<string, number>();
  for (const l of links) counts.set(l.folder, (counts.get(l.folder) ?? 0) + 1);
  console.log(`${links.length} links in ${counts.size} folders:\n`);
  for (const [name, n] of counts) console.log(`${String(n).padStart(5)}  ${name || "(no folder)"}`);
  console.log('\nNothing captured. Add --folder "Name" or --all.');
  process.exit(0);
}

const wanted = all ? links : links.filter((l) => `/${l.folder}/`.includes(`/${folder}/`));
const library = process.env.LIBRARY_URL ?? "http://localhost:3000";
const call = async (path: string, init?: RequestInit) => {
  const res = await fetch(`${library}/api${path}`, init).catch(() => null);
  if (!res) {
    console.error(`No library answers at ${library}. Start it with: bun src/server.ts`);
    process.exit(1);
  }
  return res;
};

const key = (url: string) => normalizeUrl(url) ?? url;
const saved = (await (await call("/captures?all=1")).json()) as { data: { url: string }[] };
const have = new Set(saved.data.map((c) => key(c.url)));
const fresh = [...new Map(wanted.map((l) => [key(l.url), l.url])).entries()].filter(([k]) => !have.has(k)).map(([, url]) => url);

let queued = 0;
for (let i = 0; i < fresh.length; i += 20) {
  const res = await call("/captures", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls: fresh.slice(i, i + 20) }) });
  if (res.ok) queued += ((await res.json()) as { jobs: unknown[] }).jobs.length;
  else console.error(`A batch was refused: ${res.status} ${await res.text()}`);
}
console.log(`${wanted.length} links chosen, ${wanted.length - fresh.length} already saved or repeated, ${queued} queued. The server captures them in the background. Follow it with: bun run jobs`);
