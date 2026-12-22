// Captures one real link while the canvas is open and saves screenshots of its card at each
// stage: visiting (live frames), reading (the eyedropper), and the finished card. Also checks a
// link that fails.
// usage: node web/bench/generating-check.mjs <folder for the screenshots> [link] [base url]
import { chromium } from "playwright"
import path from "path"

const out = process.argv[2] || "."
const link = process.argv[3] || "https://stripe.com"
const base = process.argv[4] || "http://localhost:3000"
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 650 }, deviceScaleFactor: 1.5 })).newPage()
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))

await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await page.waitForTimeout(1200)
// look at the cards at 100%, around the first one in the field
await page.keyboard.press("f")
await page.waitForTimeout(1200)

const post = (urls) => page.evaluate((u) => fetch("/api/captures", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls: u }) }).then((r) => r.status), urls)
const cardBox = async () => {
  // the job card is a DOM node on the canvas
  const el = page.locator("[data-node^='job:']").first()
  if (!(await el.count())) return null
  return el.boundingBox()
}
const snap = async (name) => {
  const box = await cardBox()
  if (!box) return console.log(name.padEnd(14), "no card on screen")
  const pad = 24
  await page.screenshot({ path: path.join(out, name + ".png"), clip: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: Math.min(1280, box.width + pad * 2), height: Math.min(650, box.height + pad * 2) } })
  const cap = await page.locator("[data-node^='job:'] .g-cap").first().textContent().catch(() => "")
  console.log(name.padEnd(14), `${Math.round(box.width)}x${Math.round(box.height)}`, JSON.stringify(cap))
}

console.log("post", await post([link]))
// bring the new card to 200% so what it shows can be read in the screenshots
await page.waitForSelector("[data-node^='job:']", { timeout: 15000 })
await page.waitForTimeout(400)
await page.evaluate(() => {
  const id = document.querySelector("[data-node^='job:']").dataset.node
  window.__surface.flyTo(window.__surface.targetOf(id), 2)
})
await page.waitForTimeout(1500)
const stages = new Map()
const t0 = Date.now()
let n = 0
for (;;) {
  await page.waitForTimeout(700)
  const box = await cardBox()
  if (!box) {
    if (Date.now() - t0 > 90000) break
    if (n > 3) break
    continue
  }
  n++
  const cap = await page.locator("[data-node^='job:'] .g-cap").first().textContent().catch(() => "")
  const marks = await page.locator("[data-node^='job:'] .g-mark.in").count()
  const key = (cap || "").replace(/[\d,]+/g, "#").slice(0, 28) + "|" + marks
  if (!stages.has(key)) {
    stages.set(key, 1)
    // the card grows when it is read: keep it in view at 100%
    if (/^Reading colours/.test(cap) && marks === 0) {
      await page.evaluate(() => {
        const id = document.querySelector("[data-node^='job:']").dataset.node
        window.__surface.flyTo(window.__surface.targetOf(id), 1)
      })
      await page.waitForTimeout(900)
    }
    await snap(`g${String(stages.size).padStart(2, "0")}`)
  }
  if (Date.now() - t0 > 90000) break
}
await page.waitForTimeout(1500)
await page.keyboard.press("f")
await page.waitForTimeout(1500)
const st = await page.evaluate(() => window.__surface.stats())
console.log("after:", JSON.stringify({ cards: st.cards, withoutPicture: st.blank, jobs: await page.locator("[data-node^='job:']").count() }))
await page.screenshot({ path: path.join(out, "final.png") })

// a link that cannot be captured: fast, in place, with the reason
console.log("post", await post(["https://this-site-does-not-exist-9f3k2.example"]))
await page.waitForSelector("[data-node^='job:']", { timeout: 15000 })
await page.evaluate(() => {
  const id = document.querySelector("[data-node^='job:']").dataset.node
  window.__surface.flyTo(window.__surface.targetOf(id), 2)
})
const t1 = Date.now()
let sawFailed = false
while (Date.now() - t1 < 40000) {
  await page.waitForTimeout(500)
  if (!sawFailed && (await page.locator("[data-node^='job:'] .g-shot.failed").count())) {
    sawFailed = true
    await snap("failed")
  }
  if (sawFailed && !(await page.locator("[data-node^='job:']").count())) break
}
console.log("failure shown on its card:", sawFailed)
console.log("problems:", problems.length ? problems : "none")
await browser.close()
