import { chromium } from "playwright"
const browser = await chromium.launch({ channel: "msedge", headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
for (const v of [2, 3, 4]) {
  await page.goto(`http://localhost:5199/lab/bar/light.html?v=${v}`)
  await page.locator(".light").waitFor()
  const read = () => page.evaluate(() => { const e = document.querySelector(".light > :last-child"); return [getComputedStyle(e).strokeDashoffset, Math.round(document.getAnimations().find((a) => a.effect.target === e)?.currentTime ?? -1)] })
  const seen = []
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(230); seen.push((await read()).join(" @")) }
  console.log(v, seen.join(" | "))
}
await browser.close()
