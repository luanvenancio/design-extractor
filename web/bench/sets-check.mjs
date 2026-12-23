// Walks sets in headless Edge and saves screenshots. It makes sets through the API and deletes them
// at the end; run it against a private copy of a library.
// usage: node web/bench/sets-check.mjs <folder for the screenshots> [base url]
import { chromium } from "playwright"
import { mkdirSync } from "fs"
import path from "path"

const out = process.argv[2] || "."
const base = process.argv[3] || "http://localhost:3000"
mkdirSync(out, { recursive: true })
const api = async (method, p, body) => {
  const res = await fetch(`${base}/api${p}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) })
  return res.status === 204 ? null : res.json()
}
const captures = (await api("GET", "/captures")).data.filter((c) => c.kind === "capture" && c.status !== "blocked")
if (captures.length < 8) throw new Error("needs a library with at least 8 captures")
const PREFIX = "Check "
const made = []
const cleanUp = async () => {
  for (const s of (await api("GET", "/sets")).data) if (made.includes(s.id) || s.name.startsWith(PREFIX)) await api("DELETE", `/sets/${s.id}`)
}
await cleanUp()
made.push((await api("POST", "/sets", { name: PREFIX + "atlas", urls: captures.slice(0, 6).map((c) => c.url) })).id)

// a page of our own to capture
const site = Bun.serve({
  port: 0,
  fetch: (req) => new Response(`<!doctype html><title>${PREFIX}page</title><body style="margin:0;font-family:Georgia"><h1>${PREFIX}${new URL(req.url).pathname}</h1>${"<p>A paragraph of ordinary words, to make a page worth keeping.</p>".repeat(40)}</body>`, { headers: { "content-type": "text/html" } }),
})
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
const page = await (await browser.newContext({ viewport: { width: 1280, height: 650 }, deviceScaleFactor: 1.5, permissions: ["clipboard-read", "clipboard-write"] })).newPage()
const problems = []
page.on("console", (m) => m.type() === "error" && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
page.on("response", (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`))
const shot = (n) => page.screenshot({ path: path.join(out, n + ".png") })
const settle = (ms = 1200) => page.waitForTimeout(ms)
const check = (ok, what) => {
  console.log(ok ? "ok  " : "FAIL", what)
  if (!ok) problems.push(what)
}
const stored = async (name) => (await api("GET", "/sets")).data.find((s) => s.name === name)
const label = () => page.locator(".cv-label strong").first().textContent({ timeout: 1000 }).catch(() => null)
const menu = () => page.getByRole("button", { name: "Sets", exact: true }).click()

await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().pending === 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await settle(1500)

await menu()
await settle(600)
await page.getByRole("button", { name: new RegExp(PREFIX + "atlas") }).first().hover()
await settle(500)
await shot("s1-menu")
await page.getByRole("button", { name: new RegExp(PREFIX + "atlas") }).first().click()
await settle(1800)
check((await label()) === PREFIX + "atlas", "the set gathers under its name")
await shot("s2-open")
await page.keyboard.press("Escape")
await settle(1500)
check((await label()) !== PREFIX + "atlas", "Escape closes the set")

await menu()
await page.getByRole("radio", { name: "Page types" }).click()
await settle(500)
await shot("s3-types")
await page.locator("[data-sets-menu] button[data-set^='auto:']").first().click()
await settle(1800)
await shot("s4-type-open")
const typeName = await label()
const before = (await api("GET", "/sets")).data.map((s) => s.id)
await page.getByRole("button", { name: "Save as set" }).click()
await settle(1800)
const copy = (await api("GET", "/sets")).data.find((s) => !before.includes(s.id))
check(!!copy && copy.name === typeName && copy.urls.length > 0, "Save as set stores an editable copy")
if (copy) made.push(copy.id)
await shot("s5-saved-copy")
await page.keyboard.press("Escape")
await settle(1200)

await menu()
await page.getByRole("radio", { name: "My sets" }).click().catch(() => {})
await page.getByRole("button", { name: `Manage ${PREFIX}atlas` }).click()
await page.getByRole("menuitem", { name: "Rename" }).click()
await page.getByRole("textbox", { name: "New name" }).fill(PREFIX + "renamed")
await page.keyboard.press("Enter")
await settle(600)
check(!!(await stored(PREFIX + "renamed")), "Rename is stored")
await page.getByRole("button", { name: `Manage ${PREFIX}renamed` }).click()
await page.getByRole("menuitem", { name: "Archive" }).click()
await settle(600)
check((await stored(PREFIX + "renamed"))?.archived === true, "Archive is stored")
await page.getByRole("button", { name: /^Archived \(/ }).click()
await settle(400)
await shot("s6-archived")
await page.getByRole("button", { name: new RegExp(PREFIX + "renamed") }).first().click()
await settle(1800)
await shot("s7-archived-open")
await page.getByRole("button", { name: "Restore" }).click()
await settle(800)
check((await stored(PREFIX + "renamed"))?.archived === false, "Restore is stored")
await shot("s8-restored")

// ---------- adding from a card ----------
const atlas = PREFIX + "atlas2"
made.push((await api("POST", "/sets", { name: atlas, urls: [captures[0].url] })).id)
await page.reload({ waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().pending === 0, null, { timeout: 30000 })
await settle(1500)
const [one, two] = [captures[1], captures[2]]
// the middle of a card's picture, on the screen, after flying to it
const goTo = async (id, zoom = 1) => {
  await page.evaluate(([i, z]) => window.__surface.flyTo(window.__surface.targetOf(i), z), [id, zoom])
  await settle(1500)
}
const middle = (id) => page.evaluate((i) => { const s = window.__surface, t = s.targetOf(i); return { x: (t.x + t.w / 2) * s.cam.z + s.cam.x, y: (t.y + 60) * s.cam.z + s.cam.y } }, id)
const hover = async (id) => {
  const p = await middle(id)
  await page.mouse.move(p.x - 3, p.y)
  await page.mouse.move(p.x, p.y)
  await settle(500)
}
const has = async (url) => (await stored(atlas)).urls.includes(url)

await goTo(one.id)
await hover(one.id)
await shot("a1-add-pill")
await page.locator(".card-add .ca-act").click()
await page.locator("[data-set-picker]").waitFor()
await settle(600)
await shot("a2-picker")
await page.locator("[data-set-picker] [cmdk-item]", { hasText: atlas }).click()
await page.keyboard.press("Escape")
await settle(800)
check(await has(one.url), "a card's Add puts the page in the picked set")

await goTo(two.id)
await hover(two.id)
await page.locator(`.card-add[data-follow="${two.id}"] .ca-act`).click()
await settle(600)
check(await has(two.url), "with a set chosen, one press adds")
await shot("a3-added")
await page.mouse.move(40, 300)
await settle(400)
await hover(two.id)
await shot("a4-remove-on-hover")
await page.locator(`.card-add[data-follow="${two.id}"] .ca-act`).hover()
await settle(400)
await shot("a5-remove")
await page.locator(`.card-add[data-follow="${two.id}"] .ca-act`).click()
await settle(600)
check(!(await has(two.url)), "Remove takes it out")
await page.getByRole("button", { name: "Undo" }).first().click()
await settle(600)
check(await has(two.url), "Undo puts it back")

// the bar stays on its card while the canvas zooms under it
await hover(two.id)
await page.keyboard.down("Control")
for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -10)
await page.keyboard.up("Control")
await settle(1200)
const off = await page.evaluate((id) => {
  const s = window.__surface, t = s.targetOf(id), el = document.querySelector(`.card-add[data-follow="${id}"]`)
  if (!el) return null
  const b = el.getBoundingClientRect(), c = document.querySelector(".cv").getBoundingClientRect()
  return { x: Math.abs(b.left - c.left - (t.x * s.cam.z + s.cam.x)), y: Math.abs(b.top - c.top - (t.y * s.cam.z + s.cam.y)), zoom: s.cam.z, scale: window.visualViewport.scale }
}, two.id)
check(!!off && off.x <= 2 && off.y <= 2 && off.zoom > 1.2 && off.scale === 1, `Ctrl+wheel over the bar zooms the canvas and the bar stays on its card ${JSON.stringify(off)}`)
await shot("a6-zoomed")

// selection: Shift+click two cards, then the picker
await page.keyboard.press("f")
await settle(1800)
await page.keyboard.down("Shift")
for (const c of [captures[3], captures[4]]) {
  const p = await middle(c.id)
  await page.mouse.click(p.x, p.y)
}
await page.keyboard.up("Shift")
await settle(500)
await shot("a7-selected")
check((await page.getByText("2 selected").count()) === 1, "Shift+click selects")
await page.keyboard.press("s")
await page.locator("[data-set-picker] [cmdk-item]", { hasText: atlas }).click()
await page.keyboard.press("Escape")
await settle(600)
check((await has(captures[3].url)) && (await has(captures[4].url)), "S adds the selection")
await page.keyboard.press("Escape")
await settle(400)
check((await page.getByText("2 selected").count()) === 0, "Escape clears the selection")

// the details panel lists the sets of its capture
await goTo(two.id)
const at = await middle(two.id)
await page.mouse.click(at.x, at.y)
await settle(1500)
await shot("a8-panel")
check((await page.locator("[data-panel-sets]", { hasText: atlas }).count()) === 1, "the details name the set")
await page.keyboard.press("Escape")

// ---------- the search and add bar ----------
await cleanUp()
await page.reload({ waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().pending === 0, null, { timeout: 30000 })
await settle(1500)
const field = page.locator("[data-slot=command-input]").first()
const focused = () => page.evaluate(() => document.activeElement?.matches("[data-slot=command-input]"))
const cam = () => page.evaluate(() => JSON.stringify([window.__surface.cam.x, window.__surface.cam.y, window.__surface.cam.z].map((v) => Math.round(v * 100))))
const chip = () => page.locator("[data-set-chip]")
const row = (text) => page.locator(".omni-focus [cmdk-item]", { hasText: text }).first()

const still = await cam()
await menu()
await page.getByRole("button", { name: "New set" }).click()
await settle(600)
check(await focused(), "New set puts the cursor in the field")
const bar = PREFIX + "bar"
await field.fill(bar)
await settle(400)
await shot("b1-naming")
await page.keyboard.press("Enter")
await settle(800)
check((await stored(bar))?.urls.length === 0, "the new set is stored empty")
check((await cam()) === still, "the view does not move")
check(await focused(), "focus stays in the field")
check((await chip().count()) === 1, "the set is chosen")
await shot("b2-empty-set")
await page.keyboard.press("Enter")
await settle(600)
check((await stored(bar)).urls.length === 0, "Enter on the empty field adds nothing")

await field.fill("notion")
await settle(600)
await shot("b3-add-list")
await page.locator(".omni-focus [cmdk-item][data-value^='addto-']").first().click()
await settle(800)
check((await stored(bar)).urls.length === 1, "a page is added from the list")
check(await focused(), "and the field stays for the next one")
await field.fill("")
await settle(500)
await shot("b4-suggestions")

// searching with a set chosen: the set above what is not in it
await field.fill("documentation")
await page.locator(".omni-focus [cmdk-item][data-value='search']").click()
await page.waitForFunction(() => !document.querySelector("[data-busy=true]"), null, { timeout: 30000 })
await settle(2200)
check((await page.locator(".cv-label strong", { hasText: "Not in the set" }).count()) === 1, "what is not in the set sits under it")
await shot("b5-split")
const match = await page.evaluate(() => {
  const s = window.__surface
  for (const el of document.querySelectorAll(".card-add .ca-act[data-state=add]")) {
    const b = el.getBoundingClientRect()
    const card = el.closest(".card-add").getBoundingClientRect()
    if (b.top > 60 && b.bottom < window.innerHeight - 80) return { x: card.left + card.width / 2, y: card.top + card.height / 3 }
  }
  return null
})
check(!!match, "a match offers Add")
if (match) await page.mouse.click(match.x, match.y)
await settle(1000)
check((await stored(bar)).urls.length === 2, "a click on a match adds it")
await page.getByRole("button", { name: `Leave ${bar}` }).click()
await settle(1500)
check((await chip().count()) === 0, "the chip leaves the set")

// keep search results as a set
await page.keyboard.press("/")
await field.fill("documentation")
await page.locator(".omni-focus [cmdk-item][data-value='search']").click()
await page.waitForFunction(() => !document.querySelector("[data-busy=true]"), null, { timeout: 30000 })
await settle(2200)
await shot("b6-keep-button")
await page.getByRole("button", { name: "Keep", exact: true }).click()
await settle(700)
await shot("b7-keep-rows")
const known = (await api("GET", "/sets")).data.map((s) => s.id)
await row("Save as a new set").click()
await settle(2000)
const kept = (await api("GET", "/sets")).data.find((s) => !known.includes(s.id))
check(!!kept && kept.urls.length > 1, "the results are kept as a set")
if (kept) made.push(kept.id)
const name = page.getByRole("textbox", { name: "Name of the new set" })
check((await name.count()) === 1, "its name is offered for change")
await shot("b8-kept")
await name.fill(PREFIX + "kept")
await page.keyboard.press("Enter")
await settle(800)
check(!!(await stored(PREFIX + "kept")), "the new name is stored")
await page.getByRole("button", { name: `Leave ${PREFIX}kept` }).click()
await settle(1500)

// a link pasted into a set joins it once it is captured
const paste = PREFIX + "paste"
made.push((await api("POST", "/sets", { name: paste })).id)
await page.reload({ waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().pending === 0, null, { timeout: 30000 })
await settle(1500)
await page.keyboard.press("/")
await field.fill(paste)
await row(paste).click()
await settle(1500)
const link = `${site.url.href}p${Date.now()}`
await page.evaluate((u) => navigator.clipboard.writeText(u), link)
await page.mouse.move(600, 300)
await page.keyboard.press("Control+V")
await page.waitForSelector("[data-node^='job:']", { state: "attached", timeout: 10000 })
await page.waitForFunction(() => !document.querySelector("[data-node^='job:']"), null, { timeout: 90000 })
await settle(2000)
const joined = (await stored(paste)).urls
check(joined.length === 1 && joined[0].endsWith(new URL(link).pathname), `the captured page joined the set ${JSON.stringify(joined)}`)
check((await chip().textContent())?.includes("1"), "and the chip counts it")
await shot("b9-pasted")
// the page captured for this check does not stay in the library
for (const c of (await api("GET", "/captures")).data) if (c.url?.startsWith(site.url.href.replace(/\/$/, ""))) await api("DELETE", `/captures/${c.id}`)
site.stop(true)

// the list opens on the row nearest the field, however much it holds above
// enough sets to take the list past its height
for (let i = 0; i < 8; i++) made.push((await api("POST", "/sets", { name: `${PREFIX}a set with a long name, number ${i}`, urls: [captures[0].url] })).id)
await page.reload({ waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0, null, { timeout: 30000 })
await settle(1500)
await page.keyboard.press("/")
await settle(900)
const cut = await page.evaluate(() => {
  const list = document.querySelector("[cmdk-list]"), row = list.querySelector("[cmdk-item][data-selected=true]")
  return Math.round(row.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom)
})
check(await page.evaluate(() => { const l = document.querySelector("[cmdk-list]"); return l.scrollHeight > l.clientHeight }), "the list is longer than it shows")
check(cut <= 1, `the row Enter takes is in view (${cut} px past the list)`)
await shot("b10-tall-list")

// ---------- with cards in motion ----------
await cleanUp()
const other = PREFIX + "motion"
made.push((await api("POST", "/sets", { name: other, urls: [captures[0].url] })).id)
await page.reload({ waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().pending === 0, null, { timeout: 30000 })
await settle(1500)
// a still pointer over a camera in flight: the cards passing under it offer nothing
await goTo(captures[1].id)
await page.mouse.move(640, 300)
await settle(500)
const flying = await page.evaluate(() => new Promise((done) => {
  const s = window.__surface
  let frames = 0, offered = 0
  s.flyTo(s.targetOf([...document.querySelectorAll("[data-node]")].at(-1).dataset.node), 1)
  const look = () => {
    // the first frames still hold the button that was there before the flight
    if (s.fly && ++frames > 12) offered += document.querySelectorAll(".card-add:not([data-leaving])").length
    if (s.fly) requestAnimationFrame(look)
    else done({ frames, offered })
  }
  requestAnimationFrame(look)
}))
check(flying.frames > 12 && flying.offered === 0, `no button on cards flying past ${JSON.stringify(flying)}`)
// while a new arrangement is dealt in, what goes over the cards waits for them
await page.keyboard.press("f")
await settle(1500)
await page.evaluate(() => {
  window.__dealt = { frames: 0, seen: 0 }
  const look = () => {
    if (window.__surface.next) {
      window.__dealt.frames++
      if (getComputedStyle(document.querySelector(".cv-over")).opacity !== "0") window.__dealt.seen++
    }
    requestAnimationFrame(look)
  }
  look()
})
await page.keyboard.press("/")
await field.fill("documentation")
await page.locator(".omni-focus [cmdk-item][data-value='search']").click()
await page.waitForFunction(() => !document.querySelector("[data-busy=true]"), null, { timeout: 30000 })
await settle(2200)
const dealt = await page.evaluate(() => window.__dealt)
check(dealt.frames > 0 && dealt.seen === 0, `nothing over the cards while they are dealt ${JSON.stringify(dealt)}`)
await page.keyboard.press("Escape")
await settle(1500)
// a link the server does not take, sent into a set, is still in the bar
await page.route("**/api/captures", (route) => (route.request().method() === "POST" ? route.fulfill({ status: 400, json: { error: "no", rejected: ["https://refused.example"] } }) : route.continue()))
const refused = problems.length
await page.keyboard.press("/")
await field.fill("https://refused.example")
await row(other).click()
await settle(1500)
check((await field.inputValue()) === "https://refused.example", "a refused link sent into a set stays in the bar")
// the refusal itself is the point, not a problem
for (let i = problems.length - 1; i >= refused; i--) if (/400/.test(problems[i])) problems.splice(i, 1)
await page.unroute("**/api/captures")

await cleanUp()
console.log("problems:", problems.length ? problems : "none")
await browser.close()
process.exit(problems.length ? 1 : 0)
