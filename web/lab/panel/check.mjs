// THROWAWAY: loads every state in every option, saves a picture of each and lists what went wrong.
// node web/lab/panel/check.mjs <folder> [state ...]
import { mkdirSync } from "node:fs"
import { chromium } from "playwright"

const out = process.argv[2]
const only = process.argv.slice(3)
mkdirSync(out, { recursive: true })
const browser = await chromium.launch().catch(() => chromium.launch({ channel: "msedge" }))
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
const errors = []
page.on("pageerror", (e) => errors.push(e.message))
page.on("console", (m) => m.type() === "error" && errors.push(m.text()))

const base = "http://localhost:5191/lab/panel/states.html"
await page.goto(base)
await page.waitForSelector("[data-state]")
const states = only.length ? only : await page.$$eval("[data-state]", (els) => els.map((e) => e.dataset.state))
for (const option of ["picture", "bare", "ticket"]) {
  for (const s of states) {
    errors.length = 0
    await page.goto(`${base}?__state=${s}&__option=${option}`)
    await page.waitForSelector("[data-state]")
    await page.waitForTimeout(2600)
    const missing = await page.locator("text=No capture in data-panel").count()
    const broken = await page.$$eval("aside img, [role=dialog] img", (imgs) => imgs.filter((i) => i.complete && !i.naturalWidth).length)
    await page.screenshot({ path: `${out}/${option}-${s}.png` })
    const bad = errors.filter((e) => !/500|Failed to load resource/.test(e))
    if (missing || broken || bad.length) console.log(option, s, { missing, broken, errors: bad.slice(0, 2) })
  }
  console.log("done", option)
}
await browser.close()
