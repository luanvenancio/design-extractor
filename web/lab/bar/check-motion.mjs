// THROWAWAY: which changes of the bar move, and what a pointer open looks like part way.
import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
await page.goto("http://localhost:5198/")
const input = page.locator("[data-slot=command-input]")
await input.waitFor({ timeout: 60000 })
await page.waitForTimeout(2500)
const moving = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(document.getAnimations().filter((a) => a.effect.target.closest?.("[data-ui]") && !a.effect.pseudoElement).map((a) => `${a.effect.target.className.toString().split(" ")[0] || "bar"}:${a.transitionProperty}`)))))
const rest = () => page.waitForTimeout(500)
const width = () => page.locator("[data-ui]").last().evaluate((e) => e.offsetWidth)
const step = async (name, act) => { await act(); console.log(name.padEnd(18), JSON.stringify(await moving()), "w", await width()); await rest() }
const slow = () => page.evaluate(() => document.getAnimations().forEach((a) => (a.playbackRate = 0.05)))
const bar = page.locator(".omni-field")
await step("click open", () => bar.click())
await step("click outside", () => page.mouse.click(100, 300))
await step("/ open", () => page.keyboard.press("/"))
await step("type", () => page.keyboard.type("bl"))
await step("accept (chip)", () => page.keyboard.press("Enter"))
await step("search", () => page.keyboard.press("Enter"))
await step("Escape", () => page.keyboard.press("Escape"))
await page.keyboard.press("Escape"); await page.mouse.click(100, 300); await rest()
await bar.click(); await page.waitForTimeout(40); await slow(); await page.waitForTimeout(900); await page.screenshot({ path: `${out}/m-opening.png` })
await page.evaluate(() => document.getAnimations().forEach((a) => (a.playbackRate = 1))); await rest(); await page.screenshot({ path: `${out}/m-open.png` })
// interrupted: closed and opened again mid-way
await page.mouse.click(100, 300); await page.waitForTimeout(60); await bar.click(); await rest()
console.log("reopened mid-close: rows", await page.locator("[cmdk-item]").count(), "closing", await page.locator(".omni-drawer").getAttribute("data-closing"))
console.log(problems.join("\n") || "no console problems")
await browser.close()
