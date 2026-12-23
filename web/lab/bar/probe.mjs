// THROWAWAY: how the live bar behaves under keys, the pointer and its opening motion.
import { chromium } from "playwright"
const out = process.argv[2]
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
await page.goto("http://localhost:3000/")
const input = page.locator("[data-slot=command-input]")
await input.waitFor({ timeout: 60000 })
await page.evaluate(() => localStorage.setItem("design-extractor.recent-searches", JSON.stringify(["blue", "pricing page"])))
await page.reload(); await input.waitFor(); await page.waitForTimeout(2000)
const focus = () => page.evaluate(() => { const e = document.activeElement; return e === document.body ? "body" : e.getAttribute("aria-label") || e.textContent.trim().slice(0, 30) || e.tagName })
const sel = () => page.locator("[cmdk-item][data-selected=true]").first().innerText().then((t) => t.replace(/\s+/g, " ")).catch(() => "-")
const open = async () => { await input.focus(); await page.waitForTimeout(100) }
const log = async (k) => console.log(k.padEnd(34), "focus:", (await focus()).padEnd(22), "selected:", await sel(), "| text:", JSON.stringify(await input.inputValue()))
const press = async (label, key) => { await page.keyboard.press(key); await page.waitForTimeout(80); await log(label) }
await open(); await log("open")
await press("ArrowUp", "ArrowUp"); await press("ArrowUp again", "ArrowUp"); await press("ArrowDown", "ArrowDown")
await press("End", "End"); await press("Tab (empty)", "Tab"); await press("Tab again", "Tab"); await press("Shift+Tab", "Shift+Tab")
await open(); await page.keyboard.type("bl"); await log("typed bl"); await press("Tab (suggestion)", "Tab"); await press("Backspace (removes chip)", "Backspace")
await page.keyboard.type("blue "); await log("typed 'blue '"); await press("Escape (chip pending)", "Escape"); await open(); await log("reopened")
await press("Backspace", "Backspace")
await page.keyboard.type("tail"); await press("Escape (with text)", "Escape"); await open(); await log("reopened"); await input.fill("")
await page.evaluate(() => document.activeElement.blur()); await press("/", "/"); await page.evaluate(() => document.activeElement.blur()); await press("Control+K", "Control+k"); await press("Control+K while open", "Control+k")
// targets
await input.fill(""); await page.keyboard.type("blue ")
const size = async (l) => (await l.count()) ? l.first().boundingBox().then((b) => `${Math.round(b.width)}x${Math.round(b.height)}`) : "-"
console.log("chip remove target", await size(page.locator("[aria-label='Remove blue']")), "chip", await size(page.locator(".omni-chip")))
await input.fill(""); await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace")
console.log("recent remove target", await size(page.locator("[aria-label^='Remove “']")))
// the opening, frame by frame
await page.keyboard.press("Escape"); await page.evaluate(() => document.activeElement.blur()); await page.mouse.click(60, 300); await page.waitForTimeout(500)
const box = await page.locator(".omni-field").boundingBox()
await page.evaluate(() => { window.__f = []; const t0 = performance.now(); const tick = () => { const bar = document.querySelector(".omni-focus").parentElement; const chips = [...document.querySelectorAll("[cmdk-item]")]; const tops = new Set(chips.filter((c) => c.className.includes("rounded-full")).map((c) => c.offsetTop)); window.__f.push([Math.round(performance.now() - t0), bar.offsetWidth, Math.round(document.querySelector(".omni-drawer")?.offsetHeight ?? 0), tops.size]); if (performance.now() - t0 < 320) requestAnimationFrame(tick) }; requestAnimationFrame(tick) })
await page.mouse.click(box.x + 80, box.y + box.height / 2); await page.waitForTimeout(400)
console.log("frames [ms, width, list height, chip rows]:", JSON.stringify(await page.evaluate(() => window.__f)))
await browser.close()
