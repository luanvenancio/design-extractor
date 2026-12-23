import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch({ channel: "msedge", headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3 })
await page.route("**/api/search*", async (r) => { await new Promise((d) => setTimeout(d, 4000)); await r.continue() })
await page.goto("http://localhost:3000/")
const input = page.locator("[data-slot=command-input]")
await input.waitFor({ timeout: 60000 }); await page.waitForTimeout(2000)
await page.keyboard.press("/"); await input.fill("notion"); await page.keyboard.press("Enter"); await page.waitForTimeout(800)
await page.evaluate(() => document.getAnimations().filter((a) => a.animationName === "omni-comet").forEach((a) => { a.pause(); a.currentTime = 700 }))
const b = await page.locator(".omni-focus").boundingBox(); for (const [n, t] of [[1, 500], [2, 800]]) { await page.evaluate((t) => document.getAnimations().filter((a) => a.animationName === "omni-comet").forEach((a) => (a.currentTime = t)), t); await page.screenshot({ path: `${out}/tail${n}.png`, clip: { x: b.x - 4, y: b.y - 6, width: b.width + 8, height: b.height + 12 } }) }
await browser.close()
