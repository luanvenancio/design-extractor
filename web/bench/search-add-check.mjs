// Walks search and adding in headless Edge and saves screenshots: the bar opening, a search
// with its results group, a filter, clearing, a link pasted at the pointer, a link typed in the bar.
// usage: node web/bench/search-add-check.mjs <folder for the screenshots> [base url]
import { chromium } from "playwright"
import path from "path"

const out = process.argv[2] || "."
const base = process.argv[3] || "http://localhost:3000"
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, permissions: ["clipboard-read", "clipboard-write"] })
const page = await ctx.newPage()
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))
const shot = (n) => page.screenshot({ path: path.join(out, n + ".png") })
const settle = (ms = 800) => page.waitForTimeout(ms)
const cam = () => page.evaluate(() => ({ z: +window.__surface.cam.z.toFixed(2), x: Math.round(window.__surface.cam.x), y: Math.round(window.__surface.cam.y) }))
const input = () => page.locator("[data-slot=command-input]")

await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await settle(1500)
const home = await cam()
await shot("1-home")

// open: "/" focuses the bar at once
const t0 = Date.now()
await page.keyboard.press("/")
await page.waitForFunction(() => document.activeElement?.matches("[data-slot=command-input]"))
console.log("bar focused after '/':", Date.now() - t0, "ms (includes the poll)")
await settle(900)
await shot("2-bar-open")

// a search: matches flow into a results group and the camera goes there
await input().fill("notion")
await settle(300)
await shot("3-typing")
await page.keyboard.press("Enter")
await page.waitForFunction(() => !document.querySelector("[data-busy=true]"), null, { timeout: 15000 })
await settle(2200)
const found = await cam()
console.log("camera moved to results:", JSON.stringify(home), "->", JSON.stringify(found))
console.log("count shown:", JSON.stringify(await page.locator(".omni-field span.tabular-nums").last().textContent().catch(() => null)))
await shot("4-results")
console.log("results label:", JSON.stringify(await page.locator(".cv-label strong").first().textContent().catch(() => null)))

// clear: Esc sends the cards home and the camera back
await page.keyboard.press("Escape")
await settle(1800)
console.log("camera after clear:", JSON.stringify(await cam()))
await shot("5-cleared")

// a filter on its own: needs no words
await page.keyboard.press("/")
await settle(600)
await page.getByRole("option", { name: /^Partial/ }).first().click()
await page.waitForFunction(() => !document.querySelector("[data-busy=true]"), null, { timeout: 15000 })
await settle(2200)
console.log("filter label:", JSON.stringify(await page.locator(".cv-label strong").first().textContent().catch(() => null)))
await shot("6-filter")
await page.keyboard.press("Escape")
await settle(1500)

// a link pasted where the pointer is
await page.evaluate(() => navigator.clipboard.writeText("https://example.net/p" + Date.now()))
await page.mouse.move(700, 450)
const before = await page.evaluate(() => window.__surface.stats().cards)
await page.keyboard.press("Control+V")
await page.waitForSelector("[data-node^='job:']", { timeout: 10000 })
await settle(700)
const at = await page.evaluate(() => {
  const s = window.__surface
  const id = document.querySelector("[data-node^='job:']").dataset.node
  const t = s.targetOf(id)
  return { x: Math.round((t.x + t.w / 2) * s.cam.z + s.cam.x), y: Math.round((t.y + 60) * s.cam.z + s.cam.y) }
})
console.log("pasted at pointer (700,450); the new card sits at", JSON.stringify(at))
await shot("7-pasted")
// wait for it to finish
await page.waitForFunction(() => !document.querySelector("[data-node^='job:']"), null, { timeout: 90000 })
await settle(1200)
console.log("cards:", before, "->", await page.evaluate(() => window.__surface.stats().cards))
await shot("8-pasted-done")

// a link typed in the bar lands in the centre of the view
await page.keyboard.press("/")
await input().fill("https://example.net/n" + Date.now())
await settle(500)
await shot("9-bar-link")
await page.keyboard.press("Enter")
await page.waitForSelector("[data-node^='job:']", { timeout: 10000 })
await settle(600)
await shot("10-bar-added")
console.log("problems:", problems.length ? problems : "none")
await page.waitForFunction(() => !document.querySelector("[data-node^='job:']"), null, { timeout: 90000 }).catch(() => {})
await browser.close()
