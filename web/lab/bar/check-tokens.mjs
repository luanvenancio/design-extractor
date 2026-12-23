// THROWAWAY: drives the Tokens autocomplete. usage: node lab/bar/check-tokens.mjs <folder>
import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch({ channel: "msedge", headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = []
page.on("console", (m) => ["error", "warning"].includes(m.type()) && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
await page.goto("http://localhost:5199/lab/bar/options.html?v=2")
const input = page.getByLabel("Search or add")
await input.waitFor({ timeout: 60000 })
const offers = () => page.getByRole("option").allInnerTexts().then((x) => x.map((t) => t.replace(/\s+/g, " ")))
for (const q of ["bl", "do", "in", "#3b", "#3b82f6", "#f00"]) {
  await input.fill(q)
  console.log(q, JSON.stringify(await offers()))
  if (q === "#3b82f6") await page.screenshot({ path: `${out}/t-hex.png` })
}
for (const [name, keys] of [["hex", "#3b82f6 "], ["type", "doc"], ["mix", "blu"]]) {
  await input.click()
  await input.press("Escape"); await input.press("Escape"); await input.click()
  await input.pressSequentially(keys)
  if (name !== "hex") { await page.screenshot({ path: `${out}/t-${name}-typing.png` }); await input.press("Enter") }
  await input.press("Enter"); await page.waitForTimeout(900)
  console.log(name, JSON.stringify(await page.locator("text=/Results:|matches$/").allInnerTexts()))
}
await page.screenshot({ path: `${out}/t-results.png` })
console.log(problems.join("\n") || "no console problems")
await browser.close()
