// Walks the canvas through its main flows in headless Edge (which uses the GPU) and saves
// screenshots, so a change can be checked by eye. The hidden Browser pane runs no animation
// frames, so this is how the canvas is checked.
// usage: node web/bench/verify.mjs <folder for the screenshots> [base url, default http://localhost:3000]
import { chromium } from "playwright"
import path from "path"

const out = process.argv[2] || "."
const base = process.argv[3] || "http://localhost:3000"
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 650 }, deviceScaleFactor: 1.5 })).newPage()
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
page.on("requestfailed", (r) => !r.failure()?.errorText.includes("ERR_ABORTED") && problems.push(`request failed: ${r.url()}`))
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))

const shot = (name) => page.screenshot({ path: path.join(out, name + ".png") })
const settle = (ms = 900) => page.waitForTimeout(ms)
const report = async (label) => {
  const st = await page.evaluate(() => window.__surface.stats())
  console.log(label.padEnd(24), JSON.stringify({ zoom: Math.round(st.zoom * 100) + "%", cards: st.cards, inView: st.inView, withoutPicture: st.blank, waiting: st.pending, widths: st.sizes.join("/"), elements: st.elements, pictureMB: st.pictureMB }))
}
const zoomTo = async (target) => {
  await page.mouse.move(640, 360)
  await page.keyboard.down("Control")
  for (let pass = 0; pass < 6; pass++) {
    const z = await page.evaluate(() => window.__surface.cam.z)
    const n = Math.round(Math.log(target / z) / 0.12)
    if (!n) break
    for (let i = 0; i < Math.abs(n); i++) await page.mouse.wheel(0, n > 0 ? -10 : 10)
    await page.waitForTimeout(350)
  }
  await page.keyboard.up("Control")
}

await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().pending === 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await settle(1500)
await report("fit")
await shot("1-fit")

await zoomTo(1)
await settle()
await report("100%")
await shot("2-100")

await zoomTo(2)
await settle()
await report("200%")
await shot("3-200")

await page.keyboard.press("f")
await settle(1500)
await page.mouse.click(640, 325)
await settle(400)
await shot("4-selected")
await page.keyboard.press("Escape")

await page.getByRole("button", { name: "Group by page type" }).click()
await settle(2500)
await report("grouped")
await shot("5-grouped")

console.log("problems:", problems.length ? problems : "none")
await browser.close()
