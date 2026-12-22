// The canvas chrome: no top bar, the label and count in the corner, grouping as an icon beside the
// zoom, a "?" for the shortcuts, and a first-time hint that goes away once used.
// usage: node web/bench/chrome-check.mjs <folder for the screenshots> [base url]
import { chromium } from "playwright"
import path from "path"

const out = process.argv[2] || "."
const base = process.argv[3] || "http://localhost:3000"
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } })
const page = await ctx.newPage()
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
const ok = (name, pass, extra = "") => console.log(pass ? "ok  " : "FAIL", name, extra)
const settle = (ms = 700) => page.waitForTimeout(ms)

await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await settle(1500)
await page.screenshot({ path: path.join(out, "c1-home.png") })

ok("no header element", (await page.locator("header").count()) === 0)
const top = await page.evaluate(() => document.querySelector(".cv").getBoundingClientRect().top)
ok("the canvas starts at the top of the window", top === 0, `top=${top}`)
const label = await page.locator("text=Design Extractor").first().boundingBox()
ok("label sits in the corner", !!label && label.x < 40 && label.y < 40, JSON.stringify(label && { x: Math.round(label.x), y: Math.round(label.y) }))
const placeholder = await page.locator("[data-slot=command-input]").getAttribute("placeholder")
const apiCount = (await (await fetch(base + "/api/captures")).json()).data.length
ok("the dock carries the count", (placeholder ?? "").includes(apiCount.toLocaleString("en-US")), placeholder)

const hint = page.getByText("to capture it, or press")
ok("first-time hint is shown", (await hint.count()) === 1)

// the grouping icon
const group = page.getByRole("button", { name: "Group by page type" })
ok("grouping is a button in the top right", (await group.boundingBox())?.x > 1200)
await group.hover()
await settle(900)
await page.screenshot({ path: path.join(out, "c2-group-tooltip.png") })
await group.click()
await settle(2500)
ok("grouping on: labels appear and the button is pressed", (await page.locator(".cv-label strong").count()) > 3 && (await group.getAttribute("aria-pressed")) === "true")
await page.screenshot({ path: path.join(out, "c3-grouped.png") })
await group.click()
await settle(1500)

// shortcuts
await page.getByRole("button", { name: "Keyboard shortcuts" }).click()
await settle(500)
ok("shortcut list opens from the button", (await page.getByText("Fit everything").count()) === 1)
await page.screenshot({ path: path.join(out, "c4-shortcuts.png") })
await page.keyboard.press("Escape")
await settle(400)
ok("Esc closes it", (await page.getByText("Fit everything").count()) === 0)
await page.mouse.move(600, 400)
await page.keyboard.press("Shift+Slash")
await settle(500)
ok("the ? key opens it", (await page.getByText("Fit everything").count()) === 1)
await page.keyboard.press("Escape")
await settle(400)

// the hint goes once a search is run
await page.keyboard.press("/")
await page.locator("[data-slot=command-input]").fill("notion")
await page.keyboard.press("Enter")
await page.waitForFunction(() => !document.querySelector("[data-busy=true]"), null, { timeout: 15000 })
await settle(1500)
ok("the hint is gone after a search", (await hint.count()) === 0)
await page.keyboard.press("Escape")
await settle(1500)
await page.reload({ waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0, null, { timeout: 30000 })
await settle(1500)
ok("and stays gone after a reload", (await hint.count()) === 0)
await page.screenshot({ path: path.join(out, "c5-after.png") })

// the details panel still fits beside the corner controls
const id = (await (await fetch(base + "/api/captures")).json()).data.find((x) => x.kind === "capture" && x.status === "complete").id
await page.evaluate((i) => window.__surface.flyTo(window.__surface.targetOf(i), 1), id)
await settle(1500)
const p = await page.evaluate((i) => { const s = window.__surface, t = s.targetOf(i); return { x: (t.x + t.w / 2) * s.cam.z + s.cam.x, y: (t.y + 80) * s.cam.z + s.cam.y } }, id)
await page.mouse.click(p.x, p.y)
await settle(1500)
await page.screenshot({ path: path.join(out, "c6-details.png") })
ok("details open under the new layout", (await page.locator("aside[aria-label='Capture details']").count()) === 1)
console.log("problems:", problems.length ? problems : "none")
await browser.close()
