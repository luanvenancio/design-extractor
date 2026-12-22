// Walks the per-address history in headless Edge and saves screenshots: the count badge on a
// card, the History section in the details, a chosen older version, the comparison, a search that
// hits an older version, "Capture again" with nothing changed, and deleting one version.
// It captures notion.com twice and deletes one version, so run it against a throwaway library.
// usage: node web/bench/history-check.mjs <folder for the screenshots> [base url] [address to use]
import { chromium } from "playwright"
import path from "path"

const out = process.argv[2] || "."
const base = process.argv[3] || "http://localhost:3000"
const address = process.argv[4] || "notion.com"
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })
const page = await ctx.newPage()
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
page.on("response", (r) => r.status() >= 400 && r.status() !== 409 && problems.push(`${r.status()} ${r.url()}`))
page.on("response", (r) => r.request().method() === "DELETE" && console.log("DELETE", r.status()))
const shot = (n) => page.screenshot({ path: path.join(out, n + ".png") })
const settle = (ms = 800) => page.waitForTimeout(ms)
const api = (p, init) => fetch(base + p, init).then((r) => r.json())
let failed = 0
const check = (what, ok, extra = "") => {
  console.log(ok ? "ok  " : "FAIL", what, extra)
  if (!ok) failed++
}

// ---------- the API ----------
const list = (await api("/api/captures")).data.filter((i) => i.kind === "capture")
const mine = list.find((c) => c.url.includes(address))
check("list has one card per address", new Set(list.map((c) => c.url)).size === list.length, `${list.length} cards`)
check(`${address} card carries its version count`, mine?.versions > 1, `versions=${mine?.versions}`)
const all = (await api("/api/captures?all=1")).data
check("?all=1 returns every version", all.length > list.length, `${all.length} captures`)
let history = await api(`/api/captures/${mine.id}/history`)
check("history is newest first", history.versions.every((v, i, a) => !i || a[i - 1].capturedAt >= v.capturedAt))
check("history count matches the badge", history.count === mine.versions)
console.log("changes of the newest version:", JSON.stringify(history.versions[0].changes))

// ---------- the canvas ----------
await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await settle(1500)
await shot("1-home")
const pick = (id) => page.evaluate((i) => window.__surface.onNodeClick(i), id)
await page.evaluate((id) => window.__surface.flyTo(window.__surface.targetOf(id), 1.2), mine.id)
await settle(2500)
await shot("2-card-with-badge")

// ---------- the details ----------
await pick(mine.id)
await settle(1200)
await shot("3-details")
const heading = page.getByRole("heading", { name: /^History/ })
check("History section is shown", await heading.isVisible(), JSON.stringify(await heading.textContent().catch(() => null)))
await heading.scrollIntoViewIfNeeded()
await settle(300)
await shot("4-history-section")

const rows = page.locator("section:has(h3:text-matches('^History')) ul > li > button")
check("one row per version", (await rows.count()) === Math.min(6, history.count), `${await rows.count()} rows shown`)
await rows.nth(1).click()
await settle(1000)
const shownDate = await page.locator("text=/^Captured /").first().textContent()
const second = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(history.versions[1].capturedAt)
check("choosing the second row shows that version", shownDate.includes(second), shownDate)
await shot("5-older-version-in-panel")

// ---------- compare ----------
await page.getByRole("button", { name: /Compare/ }).click()
await settle(1200)
await shot("6-compare")
check("compare dialog is open", await page.getByRole("dialog").isVisible())
await page.keyboard.press("Escape")
await settle(500)

// ---------- search finds an older version ----------
await pick(mine.id) // close the panel
await settle(500)
const olderOnly = history.versions[history.versions.length - 1]
const term = (history.versions[history.versions.length - 1].title || address).split(/\s+/)[0]
await page.keyboard.press("/")
await settle(500)
await page.locator("[data-slot=command-input]").fill(address.split(".")[0])
await page.keyboard.press("Enter")
await page.waitForFunction(() => !document.querySelector("[data-busy=true]"), null, { timeout: 20000 })
await settle(2500)
const groupCount = await page.locator(".cv-label span").first().textContent().catch(() => null)
const olderCards = await page.locator(".card-sub", { hasText: "·" }).count()
console.log("results group count:", groupCount, "| cards labelled with a date:", olderCards, "| first version:", olderOnly.id.slice(0, 8), "term:", term)
await shot("7-search-all-versions")
check("a hit on an older version is shown, labelled with its date", olderCards > 0)
await page.keyboard.press("Escape")
await page.keyboard.press("Escape")
await settle(1500)

// ---------- capture again ----------
// A capture of an unchanged page is not kept: the job card says so, nothing is added, and the
// toast names the date of the version that stands.
const newest = () => api("/api/captures").then((r) => r.data.find((c) => c.url.includes(address)))
const first = await newest()
const before = first.versions
await pick(first.id)
await settle(800)
await page.getByRole("button", { name: /Capture again/ }).click()
await page.waitForSelector("[data-node^='job:']", { timeout: 10000 })
await shot("8-checking")
await page.waitForSelector("[data-sonner-toast]:has-text('Not saved')", { timeout: 120000 }).catch(() => {})
const toasts = await page.locator("[data-sonner-toast]").allTextContents()
console.log("toasts:", JSON.stringify(toasts))
await settle(1500)
await shot("9-after-recapture")
const kept = await newest()
check("capture again of an unchanged page adds no version", kept.versions === before && kept.id === first.id, `${before} -> ${kept.versions}`)
check("the page says nothing changed and it was not saved", toasts.some((t) => /Nothing changed since .*Not saved/.test(t)), JSON.stringify(toasts))
check("no job card is left behind", (await page.locator("[data-node^='job:']").count()) === 0)

// ---------- delete one version ----------
const latest = kept
const n0 = (await api(`/api/captures/${latest.id}/history`)).count
// the details are still open on this card
await page.getByRole("button", { name: /^Delete$/ }).click()
await settle(700)
await shot("10-delete-confirm")
check("deleting asks first", await page.getByRole("dialog").isVisible())
await page.getByRole("dialog").getByRole("button", { name: /Delete/ }).click()
await settle(2500)
const after = (await api("/api/captures")).data.find((c) => c.url.includes(address))
check("one version is gone and the card shows the next newest", after.versions === n0 - 1 && after.id !== latest.id, `${n0} -> ${after.versions}`)
await shot("11-after-delete")
console.log("problems:", problems.length ? problems : "none")
await browser.close()
process.exit(failed ? 1 : 0)
