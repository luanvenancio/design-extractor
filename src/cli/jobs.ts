// usage: bun run jobs                        what is queued, running and finished
//        bun run jobs pause | resume
//        bun run jobs cancel [id]            one job, or without an id everything still queued
//        bun run jobs limit <pages>          pages visited at once (1 to 8)
//        bun run jobs site-limit <n>         pages of one site at once (1 to 8)
// The server must be running (LIBRARY_URL, default http://localhost:3000).
const library = process.env.LIBRARY_URL ?? "http://localhost:3000";

const call = async (method: string, path: string, body?: unknown): Promise<any> => {
  const init: RequestInit = { method };
  if (body !== undefined) Object.assign(init, { headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const res = await fetch(`${library}/api${path}`, init).catch(() => null);
  if (!res) {
    console.error(`No library answers at ${library}. Start it with: bun src/server.ts`);
    process.exit(1);
  }
  if (res.status === 204) return null;
  const answer = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    console.error(answer.error ?? `The library answered ${res.status}`);
    process.exit(1);
  }
  return answer;
};

const show = async (status: any) => {
  const { counts } = status;
  console.log(`${status.paused ? "paused" : "running"}  (pages at once: ${status.pages}, per site: ${status.perSite})`);
  console.log(Object.entries(counts).map(([state, n]) => `${state} ${n}`).join("  "));
  const { data } = await call("GET", "/jobs");
  for (const job of data.slice(0, 20)) console.log(`${job.state.padEnd(8)} ${job.jobId}  ${job.url}`);
  if (data.length > 20) console.log(`and ${data.length - 20} more`);
};

const [command = "status", value] = process.argv.slice(2);

if (command === "status") await show(await call("GET", "/queue"));
else if (command === "pause" || command === "resume") await show(await call("PATCH", "/queue", { paused: command === "pause" }));
else if (command === "limit" || command === "site-limit") await show(await call("PATCH", "/queue", { [command === "limit" ? "pages" : "perSite"]: Number(value) }));
else if (command === "cancel" && value) {
  await call("DELETE", `/jobs/${encodeURIComponent(value)}`);
  console.log("Cancelled.");
} else if (command === "cancel") console.log(`${(await call("DELETE", "/jobs")).cancelled} queued jobs cancelled.`);
else {
  console.error("Use: bun run jobs [status | pause | resume | cancel [id] | limit <pages> | site-limit <n>]");
  process.exit(1);
}
