// Walks the capture details through their flows in headless Edge and saves screenshots:
// open, hover a colour, full page, step, Send to AI, Capture again, a failed capture.
// usage: node web/bench/detail-check.mjs <folder for the screenshots> [base url]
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
const settle = (ms = 700) => page.waitForTimeout(ms)

await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await settle(1200)

// select a card by its position on screen
const ids = await page.evaluate(() => [...document.querySelectorAll("[data-node]")].map((e) => e.dataset.node).filter((i) => !i.startsWith("label:")))
const pick = async (id) => {
  await page.evaluate((i) => window.__surface.flyTo(window.__surface.targetOf(i), 1), id)
  await settle(1400)
  const p = await page.evaluate((i) => {
    const s = window.__surface
    const t = s.targetOf(i)
    return { x: (t.x + t.w / 2) * s.cam.z + s.cam.x, y: (t.y + 80) * s.cam.z + s.cam.y }
  }, id)
  await page.mouse.click(p.x, p.y)
}
const list = await (await page.request.get(base + "/api/captures")).json()
const complete = list.data.find((x) => x.kind === "capture" && x.status === "complete")
const failure = list.data.find((x) => x.kind === "failure")

const t0 = Date.now()
await pick(complete.id)
await page.waitForSelector("aside[aria-label='Capture details']")
console.log("panel in DOM after click+fly:", Date.now() - t0, "ms (includes the 1.4 s fly)")
await settle(900)
await shot("1-open")
console.log("values:", JSON.stringify(await page.locator("aside h2").first().textContent()), "| palette items:", await page.locator("aside ul button").count())

// hover a palette colour: its place on the page is marked
await page.locator("aside ul button").nth(2).hover()
await settle(700)
await shot("2-hot")

// full page
await page.keyboard.press("Space")
await settle(600)
await shot("3-fullpage")
console.log("reader open:", await page.locator("[data-reader]").count())
await page.keyboard.press("Escape")
await settle(300)
console.log("reader after Esc:", await page.locator("[data-reader]").count(), "| panel still:", await page.locator("aside[aria-label='Capture details']").count())

// step
const pos1 = await page.locator("aside span.tabular-nums").first().textContent()
await page.keyboard.press("ArrowRight")
await settle(700)
const pos2 = await page.locator("aside span.tabular-nums").first().textContent()
console.log("step:", pos1, "->", pos2)
await page.keyboard.press("ArrowLeft")
await settle(700)

// send to AI
await page.getByRole("button", { name: "Send to AI" }).click()
await settle(1200)
await shot("4-send")
const brief = await page.locator("[role=dialog] pre").textContent()
console.log("brief starts:", JSON.stringify(brief.slice(0, 60)), "| length", brief.length)
await page.getByRole("button", { name: "Copy text" }).click()
await settle(300)
const clip = await page.evaluate(() => navigator.clipboard.readText())
console.log("clipboard equals brief:", clip.replaceAll(String.fromCharCode(13, 10), String.fromCharCode(10)) === brief)
const [download] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), page.getByRole("button", { name: "Download all" }).click()])
const file = path.join(out, download.suggestedFilename())
await download.saveAs(file)
console.log("zip:", download.suggestedFilename())
await page.keyboard.press("Escape")
await settle(400)

// capture again
const before = list.data.filter((x) => x.kind === "capture").length
await page.getByRole("button", { name: "Capture again" }).click()
await settle(500)
const jobs = await (await page.request.get(base + "/api/jobs")).json()
console.log("jobs after Capture again:", jobs.data.length, "(captures stored before:", before + ")")

// a failed capture
if (failure) {
  await page.keyboard.press("Escape")
  await settle(300)
  await pick(failure.id)
  await settle(900)
  await shot("5-failed")
  console.log("failed panel has Try again:", await page.getByRole("button", { name: "Try again" }).count())
}
console.log("problems:", problems.length ? problems : "none")
await browser.close()
