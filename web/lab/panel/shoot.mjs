// THROWAWAY: the three takes, what opens in them, and the date menu. node web/lab/panel/shoot.mjs <folder>
import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch().catch(() => chromium.launch({ channel: "msedge" }))
const page = await browser.newPage({ viewport: { width: 760, height: 900 } })
const errors = []
page.on("pageerror", (e) => errors.push(e.message))
const open = async (option, state) => {
  await page.goto(`http://localhost:5191/lab/panel/states.html?__option=${option}&__state=${state}`)
  await page.waitForTimeout(3200)
  await page.keyboard.press("h")
}
const shot = (name) => page.locator("aside").screenshot({ path: `${out}/${name}.png` })
for (const v of ["picture", "bare", "ticket"]) {
  await open(v, "complete")
  await shot(`a-${v}`)
}
await open("picture", "complete")
await page.getByRole("button", { name: "Colours and fonts", exact: true }).click()
await page.getByRole("button", { name: "Copy #deeb20" }).hover()
await page.waitForTimeout(600)
await shot("b-picture-open")
await open("bare", "complete")
await page.getByRole("button", { name: "Copy #deeb20" }).hover()
await page.waitForTimeout(600)
await shot("b-bare-hover")
// date menu
await open("ticket", "versions-differ")
await page.getByRole("button", { name: /^Versions/ }).click().catch(() => {})
await page.waitForTimeout(500)
if (!(await page.locator("[data-slot=popover-content]").count())) await page.getByRole("button", { name: /^Versions/ }).click()
await page.waitForTimeout(500)
await page.screenshot({ path: `${out}/b-versions.png` })
await open("bare", "kept-loading")
await shot("b-message")
console.log(errors)
await browser.close()
