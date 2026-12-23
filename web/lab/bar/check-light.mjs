import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch({ channel: "msedge", headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const problems = []
page.on("console", (m) => m.type() === "error" && !m.text().includes("WebSocket") && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
for (const v of [1, 2, 3, 4]) {
  await page.goto(`http://localhost:5199/lab/bar/light.html?v=${v}`)
  await page.locator(".omni-focus").waitFor()
  await page.waitForTimeout(1200)
  for (const t of [0, 1]) { await page.screenshot({ path: `${out}/l-${v}-${t}.png`, clip: { x: 340, y: 640, width: 600, height: 80 } }); await page.waitForTimeout(350) }
}
console.log(problems.join("\n") || "no console problems")
await page.goto(`file:///${out}/l-sheet.html`).catch(() => {})
const fs = await import("fs")
fs.writeFileSync(`${out}/l-sheet.html`, `<body style="margin:0;background:#fff;display:grid;grid-template-columns:600px 600px;gap:2px">${[1,2,3,4].flatMap((v) => [0,1].map((t) => `<img src="l-${v}-${t}.png">`)).join("")}</body>`)
await page.setViewportSize({ width: 1202, height: 330 }); await page.goto(`file:///${out}/l-sheet.html`); await page.screenshot({ path: `${out}/l-sheet.png` })
await browser.close()
