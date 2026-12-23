// Stands in for the capture runner in tests. The URL picks the behaviour.
import { createInterface } from "node:readline";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = process.env.CAPTURE_WORK_DIR;
const send = (message) => process.stdout.write(JSON.stringify(message) + "\n");
const capture = (id, url) =>
  send({
    id,
    result: {
      _tag: "Ok",
      value: {
        snapshot: { id, url, timestamp: "2026-01-01T00:00:00.000Z", meta: { title: "ok", seoDescription: null }, signals: {}, designDescription: "" },
        paths: { screenshotRelative: "x.jpg", screenshotAbsolute: "x.jpg" },
        diagnostics: {},
      },
    },
  });

const links = (id, url) => send({ id, result: { _tag: "Ok", value: { links: [{ href: new URL("/about", url).href, text: "About" }] } } });

createInterface({ input: process.stdin }).on("line", (line) => {
  const { type, id, url = "" } = JSON.parse(line);
  if (type === "cancel") return writeFileSync(path.join(dir, `cancelled-${id}`), "");
  // a links request behaves as a capture does, and answers with the page's menu
  const success = type === "links" ? links : capture;
  const marker = path.join(dir, "crashed-once");
  if (url.includes("crash-once")) {
    if (existsSync(marker)) return success(id, url);
    writeFileSync(marker, "");
    process.exit(1);
  }
  if (url.includes("crash")) return void setTimeout(() => process.exit(1), 50);
  // each runner that hangs leaves a marker, so a test can count the tries
  if (url.includes("hang")) return writeFileSync(path.join(dir, `hung-${process.pid}`), "");
  if (url.includes("wait")) return send({ id, progress: { stage: "loading" } });
  if (url.includes("noisy")) process.stderr.write(JSON.stringify({ level: "INFO", message: "noise" }) + "\n");
  if (url.includes("slow")) return void setTimeout(() => success(id, url), 300);
  success(id, url);
});
// leaving takes a moment, as closing a browser does; the marker says it was allowed to
process.stdin.on("end", () =>
  setTimeout(() => {
    writeFileSync(path.join(dir, "left-cleanly"), "");
    process.exit(0);
  }, 300),
);
