// Walks sets in headless Edge and saves screenshots. It makes sets through the API and deletes them
// at the end; run it against a private copy of a library.
// usage: node web/bench/sets-check.mjs <folder for the screenshots> [base url]
import { chromium } from "playwright"
import { mkdirSync } from "fs"
import path from "path"

const out = process.argv[2] || "."
const base = process.argv[3] || "http://localhost:3000"
mkdirSync(out, { recursive: true })
const api = async (method, p, body) => {
  const res = await fetch(`${base}/api${p}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) })
  return res.status === 204 ? null : res.json()
}
const captures = (await api("GET", "/captures")).data.filter((c) => c.kind === "capture" && c.status !== "blocked")
if (captures.length < 8) throw new Error("needs a library with at least 8 captures")
const PREFIX = "Check "
const made = []
const cleanUp = async () => {
  for (const s of (await api("GET", "/sets")).data) if (made.includes(s.id) || s.name.startsWith(PREFIX)) await api("DELETE", `/sets/${s.id}`)
}
await cleanUp()
made.push((await api("POST", "/sets", { name: PREFIX + "atlas", urls: captures.slice(0, 6).map((c) => c.url) })).id)

const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 650 }, deviceScaleFactor: 1.5 })).newPage()
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))
const shot = (n) => page.screenshot({ path: path.join(out, n + ".png") })
const settle = (ms = 1200) => page.waitForTimeout(ms)
const check = (ok, what) => {
  console.log(ok ? "ok  " : "FAIL", what)
  if (!ok) problems.push(what)
}
const stored = async (name) => (await api("GET", "/sets")).data.find((s) => s.name === name)
const label = () => page.locator(".cv-label strong").first().textContent({ timeout: 1000 }).catch(() => null)
const menu = () => page.getByRole("button", { name: "Sets", exact: true }).click()

await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().pending === 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await settle(1500)

await menu()
await settle(600)
await page.getByRole("button", { name: new RegExp(PREFIX + "atlas") }).first().hover()
await settle(500)
await shot("s1-menu")
await page.getByRole("button", { name: new RegExp(PREFIX + "atlas") }).first().click()
await settle(1800)
check((await label()) === PREFIX + "atlas", "the set gathers under its name")
await shot("s2-open")
await page.keyboard.press("Escape")
await settle(1500)
check((await label()) !== PREFIX + "atlas", "Escape closes the set")

await menu()
await page.getByRole("radio", { name: "Page types" }).click()
await settle(500)
await shot("s3-types")
await page.locator("[data-sets-menu] button[data-set^='auto:']").first().click()
await settle(1800)
await shot("s4-type-open")
const typeName = await label()
const before = (await api("GET", "/sets")).data.map((s) => s.id)
await page.getByRole("button", { name: "Save as set" }).click()
await settle(1800)
const copy = (await api("GET", "/sets")).data.find((s) => !before.includes(s.id))
check(!!copy && copy.name === typeName && copy.urls.length > 0, "Save as set stores an editable copy")
if (copy) made.push(copy.id)
await shot("s5-saved-copy")
await page.keyboard.press("Escape")
await settle(1200)

await menu()
await page.getByRole("radio", { name: "My sets" }).click().catch(() => {})
await page.getByRole("button", { name: `Manage ${PREFIX}atlas` }).click()
await page.getByRole("menuitem", { name: "Rename" }).click()
await page.getByRole("textbox", { name: "New name" }).fill(PREFIX + "renamed")
await page.keyboard.press("Enter")
await settle(600)
check(!!(await stored(PREFIX + "renamed")), "Rename is stored")
await page.getByRole("button", { name: `Manage ${PREFIX}renamed` }).click()
await page.getByRole("menuitem", { name: "Archive" }).click()
await settle(600)
check((await stored(PREFIX + "renamed"))?.archived === true, "Archive is stored")
await page.getByRole("button", { name: /^Archived \(/ }).click()
await settle(400)
await shot("s6-archived")
await page.getByRole("button", { name: new RegExp(PREFIX + "renamed") }).first().click()
await settle(1800)
await shot("s7-archived-open")
await page.getByRole("button", { name: "Restore" }).click()
await settle(800)
check((await stored(PREFIX + "renamed"))?.archived === false, "Restore is stored")
await shot("s8-restored")

await cleanUp()
console.log("problems:", problems.length ? problems : "none")
await browser.close()
process.exit(problems.length ? 1 : 0)
