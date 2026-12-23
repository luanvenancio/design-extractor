// THROWAWAY: the busy light waits 200 ms; chips read when the field is not focused.
import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
let wait = 0
await page.route("**/api/search*", async (r) => { await new Promise((d) => setTimeout(d, wait)); await r.continue() })
await page.goto("http://localhost:3000/")
const input = page.locator("[data-slot=command-input]")
await input.waitFor({ timeout: 60000 }); await page.waitForTimeout(2000)
const watch = () => page.evaluate(() => { window.__seen = []; const el = document.querySelector(".omni-focus"); let t0 = performance.now(); window.addEventListener("keydown", (e) => { if (e.key === "Enter") { t0 = performance.now(); window.__seen = []; window.__enter = true } }, true); new MutationObserver(() => { const on = el.dataset.busy === "true", text = document.querySelector(".omni-field").textContent.includes("Searching"); if (on || text) window.__seen.push([Math.round(performance.now() - t0), on ? "light" : "", text ? "text" : ""].join(" "))  }).observe(el, { subtree: true, childList: true, attributes: true, characterData: true }) })
for (const ms of [0, 1000]) {
  wait = ms
  await page.keyboard.press("/"); await input.fill("notion " + "x".repeat(ms ? 1 : 0)); await watch(); await page.keyboard.press("Enter"); await page.waitForTimeout(ms + 1200)
  const seen = await page.evaluate(() => window.__seen)
  console.log(`search held ${ms} ms: busy first shown at`, seen.length ? `${seen[0]} ... last ${seen.at(-1)}` : "never")
  await page.getByLabel("Clear search").click(); await page.waitForTimeout(500)
}
wait = 0
const shot = (n) => page.screenshot({ path: `${out}/${n}.png`, clip: { x: 280, y: 520, width: 720, height: 200 } })
await page.keyboard.press("/")
for (const w of ["blue", "red", "#3b82f6"]) await page.keyboard.type(w + " ")
await page.keyboard.type("inter"); await page.keyboard.press("Tab"); await page.keyboard.type("doc"); await page.keyboard.press("Tab"); await page.keyboard.type("partial"); await page.keyboard.press("Tab")
await page.waitForTimeout(400); await shot("g-focused")
await page.mouse.click(60, 300); await page.waitForTimeout(600); await shot("g-blurred")
console.log(problems.join("\n") || "no console problems")
await browser.close()
