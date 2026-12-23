// THROWAWAY: the lap plays for a click and not for a key; held buttons shrink.
import { chromium } from "playwright"
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
await page.goto("http://localhost:3000/")
const input = page.locator("[data-slot=command-input]")
await input.waitFor({ timeout: 60000 }); await page.waitForTimeout(2000)
const lap = () => page.evaluate(() => getComputedStyle(document.querySelector(".omni-focus"), "::before").animationName)
for (const key of ["/", "Control+k"]) { await page.keyboard.press(key); console.log(key.padEnd(10), "lap:", await lap()); await page.keyboard.press("Escape") }
await page.locator(".omni-field").click(); console.log("click      lap:", await lap())
await page.keyboard.type("b"); console.log("then type  lap:", await lap()); await page.keyboard.press("Backspace")
const held = async (name, l) => { const b = await l.first().boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.waitForTimeout(200); console.log(name.padEnd(16), "scale while held:", await l.first().evaluate((e) => getComputedStyle(e).scale)); await page.mouse.move(5, 5); await page.mouse.up() }
await page.waitForTimeout(400)
await held("filter pill", page.locator("[cmdk-item].omni-press"))
await input.focus(); await page.keyboard.type("blue ")
await held("chip ×", page.locator("[aria-label='Remove blue']"))
console.log(problems.join("\n") || "no console problems")
await browser.close()
