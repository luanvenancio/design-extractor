// THROWAWAY: loads every state and drives each variant. usage: node lab/bar/check.mjs <folder>
import { chromium } from "playwright"
import { readFileSync } from "fs"
const out = process.argv[2], base = "http://localhost:5199/lab/bar"
const browser = await chromium.launch({ channel: "msedge", headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = []
let where = ""
page.on("console", (m) => ["error", "warning"].includes(m.type()) && problems.push(`${where}: ${m.text().slice(0, 200)}`))
page.on("pageerror", (e) => problems.push(`${where}: ${e}`))
const names = [...readFileSync("lab/bar/states.tsx", "utf8").split("const ALL")[0].split("const GROUPS")[1].matchAll(/(?:^|[{,]\s*)"?([a-z][a-z-]*)"?: \{/gm)].map((m) => m[1])
for (const n of names.filter((x) => x !== "filter" && x !== "status" && x !== "chips" || x === "chips")) {
  where = n
  await page.goto(`${base}/states.html?__state=${n}`)
  await page.locator("[data-ui]").waitFor()
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${out}/s-${n}.png` })
}
console.log(names.length, "states")
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGNkYPj/nwEImBigAAAfGgIC0UXsVQAAAABJRU5ErkJggg==", "base64")
const shot = (n) => page.waitForTimeout(700).then(() => page.screenshot({ path: `${out}/o-${n}.png` }))
for (const v of [1, 2, 3]) {
  where = `v${v}`
  await page.goto(`${base}/options.html?v=${v}`)
  const input = page.getByLabel("Search or add")
  await input.waitFor({ timeout: 60000 })
  await input.click()
  if (v === 1) { await input.fill("blu"); await shot("1-typing"); await page.getByRole("button", { name: /blue Colour/ }).click() }
  if (v === 2) { await input.pressSequentially("blue inter "); await input.pressSequentially("@tail"); await shot("2-typing"); await input.press("Enter") }
  if (v === 3) { await page.getByRole("button", { name: "Colour", exact: true }).click(); await page.getByRole("button", { name: "blue", exact: true }).click(); await shot("3-colour") }
  await input.press("Enter"); await shot(`${v}-results`)
  console.log(v, await page.locator("text=/Results:|matches/").allInnerTexts())
  await input.press("Escape")
  if (v === 3) await page.getByRole("button", { name: "Image", exact: true }).click()
  await page.locator("input[type=file]").first().setInputFiles([{ name: "a.png", mimeType: "image/png", buffer: png }, { name: "b.png", mimeType: "image/png", buffer: png }]).catch((e) => problems.push(`${v} files: ${e.message.split("\n")[0]}`))
  await input.click(); await shot(`${v}-images`)
}
console.log(problems.length ? problems.join("\n") : "no console problems")
await browser.close()
