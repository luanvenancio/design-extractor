import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
await page.route("**/api/search*", async (r) => { await new Promise((d) => setTimeout(d, 3000)); await r.continue() })
await page.goto("http://localhost:3000/")
const input = page.locator("[data-slot=command-input]")
await input.waitFor({ timeout: 60000 }); await page.waitForTimeout(2000)
await page.keyboard.press("/"); await input.fill("notion"); await page.keyboard.press("Enter")
await page.waitForTimeout(200); console.log("at 200 ms, comets:", await page.locator(".omni-comet").count())
const seen = []
for (const n of [1, 2]) { await page.waitForTimeout(600); seen.push(await page.evaluate(() => getComputedStyle(document.querySelector(".omni-comet rect:last-child")).strokeDashoffset)); await page.screenshot({ path: `${out}/c-${n}.png`, clip: { x: 340, y: 620, width: 600, height: 100 } }) }
console.log("positions:", seen.join(" then "))
await page.waitForTimeout(2500); console.log("after results, comets:", await page.locator(".omni-comet").count())
console.log(problems.join("\n") || "no console problems")
await browser.close()
