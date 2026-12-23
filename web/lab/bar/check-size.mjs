// THROWAWAY: the bar at each chip count, open and closed.
import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
await page.goto("http://localhost:3000/")
const input = page.locator("[data-slot=command-input]")
await input.waitFor({ timeout: 60000 }); await page.waitForTimeout(2000)
const shape = () => page.evaluate(() => { const f = document.querySelector(".omni-field"), i = f.querySelector("input"); return `bar ${f.closest("[data-ui]").offsetWidth} field ${f.offsetHeight} input top ${i.offsetTop} width ${i.offsetWidth}` })
const shot = (n) => page.screenshot({ path: `${out}/z-${n}.png`, clip: { x: 340, y: 560, width: 600, height: 160 } })
const add = [["blue ", null], ["red ", null], ["#3b82f6 ", null], ["inter", "Tab"], ["doc", "Tab"], ["partial", "Tab"]]
for (let n = 0; n <= add.length; n++) {
  if (n) { await page.keyboard.press("/"); await page.keyboard.type(add[n - 1][0]); if (add[n - 1][1]) await page.keyboard.press(add[n - 1][1]) } else await page.keyboard.press("/")
  await page.waitForTimeout(300); console.log(n, "open  ", await shape()); await shot(`${n}-open`)
  await page.keyboard.press("Escape"); await page.waitForTimeout(300); console.log(n, "closed", await shape()); await shot(`${n}-closed`)
}
await browser.close()
