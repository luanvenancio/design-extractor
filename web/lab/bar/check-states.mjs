// THROWAWAY: loads every state listed in the switcher. usage: node lab/bar/check-states.mjs <folder>
import { chromium } from "playwright"
const out = process.argv[2], base = "http://localhost:5199/lab/bar/states.html"
const browser = await chromium.launch({ channel: "msedge", headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = []
let where = ""
page.on("console", (m) => m.type() === "error" && problems.push(`${where}: ${m.text().slice(0, 200)}`))
page.on("pageerror", (e) => problems.push(`${where}: ${e}`))
await page.goto(base)
await page.locator("nav button").first().waitFor()
const names = await page.locator("nav button").allInnerTexts()
for (const n of names) {
  where = n
  await page.goto(`${base}?__state=${n}`)
  await page.locator(".omni-focus").waitFor()
  await page.waitForTimeout(600)
  await page.screenshot({ path: `${out}/s-${n}.png`, clip: { x: 190, y: 200, width: 1090, height: 520 } })
}
console.log(names.length, "states")
console.log(problems.join("\n") || "no console problems")
await browser.close()
