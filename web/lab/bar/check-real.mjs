// THROWAWAY: the real app's bar with chips. usage: node lab/bar/check-real.mjs <folder>
import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
await page.goto("http://localhost:5198/")
const input = page.getByLabel("Search or add").and(page.locator("input"))
await input.waitFor({ timeout: 60000 })
await page.waitForTimeout(2500)
const rows = () => page.locator("[cmdk-item]").allInnerTexts().then((x) => x.slice(0, 4).map((t) => t.replace(/\s+/g, " ")))
const state = async () => ({ chips: await page.locator(".omni-field button[aria-label^=Remove], .omni-field button[aria-label^='Stop']").evaluateAll((b) => b.map((e) => e.getAttribute("aria-label"))), field: (await page.locator(".omni-field").innerText()).replace(/s+/g, " ") })
const clear = async () => { for (let i = 0; i < 3; i++) await page.keyboard.press("Escape"); const c = page.getByLabel("Clear search"); if (await c.count()) await c.click(); await input.click(); for (let i = 0; i < 6; i++) await page.keyboard.press("Backspace") }
for (const q of ["bl", "do", "in", "#3b82f6", "@tail"]) { await input.click(); await input.fill(q); console.log(q, JSON.stringify(await rows())); await input.fill("") }
const run = async (name, steps) => { await clear(); await steps(); await page.waitForTimeout(3500); console.log(name, JSON.stringify(await state())); await page.screenshot({ path: `${out}/r-${name}.png` }) }
const type = (t) => input.pressSequentially(t, { delay: 30 })
await run("hex", async () => { await type("#3b82f6 "); await page.keyboard.press("Enter") })
await run("two", async () => { await type("blue "); await type("inter "); await page.screenshot({ path: `${out}/r-chips.png` }); await page.keyboard.press("Enter") })
await run("type", async () => { await type("doc"); await page.keyboard.press("Enter"); await page.keyboard.press("Enter") })
await run("like", async () => { await type("@tail"); await page.keyboard.press("Tab"); await page.keyboard.press("Enter") })
await run("words", async () => { await type("dark saas"); await page.keyboard.press("Enter") })
console.log(problems.join("\n") || "no console problems")
await browser.close()
