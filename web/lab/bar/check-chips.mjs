// THROWAWAY: many chips and the no-match note on the live app. usage: node lab/bar/check-chips.mjs <folder> <prefix>
import { chromium } from "playwright"
const [out, pre] = process.argv.slice(2)
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = [], times = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
page.on("requestfinished", (r) => r.url().includes("/api/search") && times.push(Math.round(r.timing().responseEnd)))
await page.goto("http://localhost:3000/")
const input = page.locator("[data-slot=command-input]")
await input.waitFor({ timeout: 60000 }); await page.waitForTimeout(2000)
const k = async (x) => { await page.keyboard.press(x); await page.waitForTimeout(150) }
const shape = () => page.evaluate(() => { const f = document.querySelector(".omni-field"); return { bar: f.closest("[data-ui]").offsetWidth, field: f.offsetHeight, lines: new Set([...f.children].map((c) => Math.round((c.offsetTop + c.offsetHeight / 2) / 20))).size, chips: f.querySelectorAll(".omni-chip").length } })
const shot = (n) => page.screenshot({ path: `${out}/${pre}-${n}.png`, clip: { x: 280, y: 330, width: 720, height: 390 } })
await k("/")
for (const w of ["blue", "red", "#3b82f6"]) { await page.keyboard.type(w + " "); await page.waitForTimeout(100) }
await page.keyboard.type("inter"); await k("Tab"); await page.keyboard.type("doc"); await k("Tab"); await page.keyboard.type("partial"); await k("Tab")
console.log("open, 6 chips", JSON.stringify(await shape())); await shot("chips-open")
await k("Enter"); await page.waitForTimeout(2500)
console.log("results, 6 chips", JSON.stringify(await shape())); await shot("chips-results")
await page.getByLabel("Clear search").click(); await page.waitForTimeout(800)
await k("/"); await page.keyboard.type("zzqxv"); await k("Enter"); await page.waitForTimeout(3000); await shot("nomatch-words")
await page.getByLabel("Clear search").click(); await page.waitForTimeout(500)
await k("/"); await page.keyboard.type("blue "); await page.keyboard.type("zzqxv"); await k("Enter")
await page.waitForTimeout(3000); await shot("nomatch-chips")
console.log("search times ms", JSON.stringify(times))
console.log(problems.join("\n") || "no console problems")
await browser.close()
