// Checks: the total in the dock, the versions pill on hover, "Capture again" playing on top of
// the current card, and the tips that come in context.
// usage: node web/bench/over-check.mjs <folder for the screenshots> [base url]
import { chromium } from "playwright"
import path from "path"

const out = process.argv[2] || "."
const base = process.argv[3] || "http://localhost:3000"
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage()
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
const ok = (name, pass, extra = "") => console.log(pass ? "ok  " : "FAIL", name, extra)
const settle = (ms = 700) => page.waitForTimeout(ms)
const api = async (p) => (await fetch(base + p)).json()
const shot = (n) => page.screenshot({ path: path.join(out, n + ".png") })
const toasts = () => page.locator("[data-sonner-toast]").allTextContents()

await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await settle(1500)
const list = (await api("/api/captures")).data

// ---------- the total belongs to the dock ----------
const placeholder = await page.locator("[data-slot=command-input]").getAttribute("placeholder")
ok("the dock says how many captures there are", new RegExp(`Search ${list.length.toLocaleString("en-US")} captures`).test(placeholder ?? ""), JSON.stringify(placeholder))
ok("the corner label has no number", (await page.locator("text=Design Extractor").first().evaluate((e) => e.parentElement.textContent)).trim() === "Design Extractor")

// ---------- versions, on hover ----------
const many = list.find((c) => c.kind === "capture" && c.versions > 1)
const centre = async (id, zoom = 1) => {
  await page.evaluate(([i, z]) => window.__surface.flyTo(window.__surface.targetOf(i), z), [id, zoom])
  await settle(1600)
  return page.evaluate((i) => { const s = window.__surface, t = s.targetOf(i); return { x: (t.x + t.w / 2) * s.cam.z + s.cam.x, y: (t.y + 90) * s.cam.z + s.cam.y } }, id)
}
let p = await centre(many.id)
await page.mouse.move(5, 5)
await settle(300)
ok("no versions pill while the pointer is elsewhere", (await page.locator("text=/\\d+ versions/").locator("visible=true").count()) === 0)
await page.mouse.move(p.x, p.y)
await settle(500)
const pill = page.locator("text=/\\d+ versions/").locator("visible=true")
ok("the pill shows on hover", (await pill.count()) === 1, await pill.first().textContent().catch(() => ""))
ok("and says how many", (await pill.first().textContent()) === `${many.versions} versions`, `${many.versions} expected`)
await shot("o1-versions-hover")
const single = list.find((c) => c.kind === "capture" && c.versions === 1)
p = await centre(single.id)
await page.mouse.move(p.x, p.y)
await settle(500)
ok("no pill on a card with one version", (await page.locator("text=/\\d+ versions/").locator("visible=true").count()) === 0)

// ---------- capture again, on top of the current card ----------
const target = list.find((c) => c.kind === "capture" && c.versions === 1 && c.status === "complete") ?? single
p = await centre(target.id)
await page.mouse.click(p.x, p.y)
await page.waitForSelector("aside[aria-label='Capture details']")
await settle(1200)
const before = await page.evaluate((i) => { const s = window.__surface, t = s.targetOf(i); return t && { x: t.x, y: t.y, h: t.h } }, target.id)
const cardsBefore = await page.evaluate(() => window.__surface.stats().cards)
await page.getByRole("button", { name: /Capture again/ }).click()
await page.waitForSelector("[data-node^='job:']", { timeout: 15000 })
await settle(1500)
const jobId = await page.evaluate(() => document.querySelector("[data-node^='job:']").dataset.node)
const during = await page.evaluate(([j, i]) => { const s = window.__surface; const t = s.targetOf(j); return { job: t && { x: t.x, y: t.y, h: t.h }, oldStillThere: !!s.targetOf(i), cards: s.stats().cards } }, [jobId, target.id])
ok("the job takes the old card's place", !!during.job && Math.abs(during.job.x - before.x) < 1 && Math.abs(during.job.y - before.y) < 1, JSON.stringify({ before, job: during.job }))
ok("the old card is not shown twice", !during.oldStillThere)
ok("its height starts as the old card's", !!during.job && Math.abs(during.job.h - before.h) < 6, `${Math.round(before.h)} vs ${Math.round(during.job?.h)}`)
ok("the panel button says it is capturing", (await page.getByRole("button", { name: /Capturing/ }).count()) === 1 && (await page.getByRole("button", { name: /Capturing/ }).isDisabled()))
await page.screenshot({ path: path.join(out, "o2-capturing-on-top.png") })
const box = await page.locator(`[data-node="${jobId}"]`).boundingBox()
if (box) await page.screenshot({ path: path.join(out, "o3-card.png"), clip: { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: box.width + 24, height: Math.min(box.height + 24, 880) } })
// wait for it to end
await page.waitForFunction(() => !document.querySelector("[data-node^='job:']"), null, { timeout: 120000 })
await settle(2500)
const after = await page.evaluate(() => window.__surface.stats().cards)
const now = (await api("/api/captures")).data.find((c) => c.kind === "capture" && c.url === target.url)
ok("when it ends there is one card for the address, in the same place", after === cardsBefore, `${cardsBefore} -> ${after}`)
const where = await page.evaluate(([a, b]) => { const s = window.__surface; const t = s.targetOf(a) ?? s.targetOf(b); return t && { x: t.x, y: t.y } }, [now.id, target.id])
ok("same slot", !!where && Math.abs(where.x - before.x) < 1 && Math.abs(where.y - before.y) < 1, JSON.stringify(where))
console.log("outcome:", now.versions > 1 ? `kept as version ${now.versions}` : "nothing changed, not saved", "| panel still open:", await page.locator("aside[aria-label='Capture details']").count())
console.log("toasts:", JSON.stringify(await toasts()))
await shot("o4-after")
ok("the button is enabled again", (await page.getByRole("button", { name: /Capture again/ }).isEnabled().catch(() => true)))
await page.keyboard.press("Escape")
await settle(500)

// ---------- tips, in context (each once) ----------
await page.evaluate(() => localStorage.removeItem("design-extractor.tips-seen"))
await page.reload({ waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0, null, { timeout: 30000 })
await settle(1500)
await page.mouse.move(800, 450)
for (let i = 0; i < 3; i++) {
  await page.mouse.wheel(0, 120)
  await settle(500)
}
ok("scrolling three times without Ctrl offers the zoom tip", (await toasts()).some((t) => /Hold Ctrl and scroll/.test(t)), JSON.stringify(await toasts()))

const c2 = list.find((c) => c.kind === "capture")
p = await centre(c2.id)
await page.mouse.move(p.x, p.y)
await page.mouse.down()
await page.mouse.move(p.x + 60, p.y + 30, { steps: 6 })
await page.mouse.up()
await settle(500)
ok("dragging a card says cards stay put", (await toasts()).some((t) => /Cards stay where they are/.test(t)))

for (let i = 0; i < 3; i++) {
  await page.keyboard.press("/")
  await settle(250)
  await page.keyboard.press("Escape")
  await settle(250)
}
ok("opening the dock three times and leaving offers a hint", (await toasts()).some((t) => /Type words like/.test(t)), JSON.stringify(await toasts()))
await shot("o5-tips")

// the same tip is never shown twice
for (let i = 0; i < 3; i++) {
  await page.keyboard.press("/")
  await settle(250)
  await page.keyboard.press("Escape")
  await settle(250)
}
const hints = (await toasts()).filter((t) => /Type words like/.test(t)).length
ok("a tip already seen does not come back", hints === 1, hints + " shown in all")
console.log("problems:", problems.length ? problems : "none")
await browser.close()
