// Walks "several pages per site" in headless Edge and saves screenshots: level rows and no
// overlap at fit and at 100%, the "N pages" badge at several zooms, the versions pill on a card
// that also has the badge, the "More pages of this site" panel section in its states, adding
// pages from it (no blink of the site's other cards), "Capture again" on a site's card, a link
// pasted over a site's row, and a search.
//
// usage: node web/bench/site-check.mjs <folder for the screenshots> [base url] [--add]
// The library needs two or more sites with several pages each, one card with versions and a
// badge, and (for the panel states) a capture whose menu was never read. --add captures pages:
// it ticks two candidates in a site's panel, pastes a link over a site's row and captures a
// card again, so it changes the library and takes a few minutes.
import { chromium } from "playwright"
import path from "path"

const args = process.argv.slice(2)
const adding = args.includes("--add")
const [out = ".", base = "http://localhost:3000"] = args.filter((a) => !a.startsWith("--"))
const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11"] })
// the user's screen: 1920 x 1080 at 150 %
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 })).newPage()
const problems = []
// "Find pages" on a page that cannot be visited answers 502 on purpose
page.on("console", (m) => m.type() === "error" && !m.text().includes("502") && problems.push(m.text()))
page.on("pageerror", (e) => problems.push(String(e)))
page.on("response", (r) => r.status() >= 400 && !r.url().endsWith("/pages") && problems.push(`${r.status()} ${r.url()}`))
const ok = (name, pass, extra = "") => console.log(pass ? "ok  " : "FAIL", name, extra)
const settle = (ms = 800) => page.waitForTimeout(ms)
const api = async (p) => (await fetch(base + p)).json()
const shot = (n, clip) => page.screenshot({ path: path.join(out, n + ".png"), ...(clip ? { clip } : {}) })
const panelShot = async (n) => {
  const box = await page.locator("aside[aria-label='Capture details']").boundingBox()
  await shot(n, box)
}

// ---------- geometry ----------

const sitesNow = async () => {
  const list = (await api("/api/captures")).data
  const jobs = (await api("/api/jobs")).data
  return { list, site: new Map([...list.map((c) => [c.id, c.site]), ...jobs.map((j) => ["job:" + j.jobId, j.site])]) }
}
const rects = () =>
  page.evaluate(() => {
    const s = window.__surface
    return [...document.querySelectorAll("[data-node]")].flatMap((e) => {
      const t = s.targetOf(e.dataset.node)
      return t && !e.dataset.node.startsWith("label:") ? [{ id: e.dataset.node, x: t.x, y: t.y, w: t.w, h: t.h }] : []
    })
  })
/** No two cards overlap, and each site of two or more is in level rows of adjacent columns with nothing between. */
const checkGeometry = async (label) => {
  const { site } = await sitesNow()
  const all = await rects()
  const cards = all.filter((r) => site.has(r.id) || r.id.startsWith("job:"))
  let overlaps = 0
  for (let i = 0; i < cards.length; i++)
    for (let k = i + 1; k < cards.length; k++) {
      const a = cards[i], b = cards[k]
      if (a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5) overlaps++
    }
  ok(`${label}: no overlap`, overlaps === 0, `${cards.length} cards, ${overlaps} overlapping pairs`)
  const bySite = new Map()
  for (const r of cards) {
    const s = site.get(r.id)
    if (!s) continue
    bySite.set(s, [...(bySite.get(s) ?? []), r])
  }
  const step = 240 + 22
  for (const [s, members] of bySite) {
    if (members.length < 2) continue
    const rows = new Map()
    for (const r of members) rows.set(Math.round(r.y), [...(rows.get(Math.round(r.y)) ?? []), r])
    const shape = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([y, rs]) => {
      const xs = rs.map((r) => r.x).sort((a, b) => a - b)
      const adjacent = xs.every((x, i) => i === 0 || Math.abs(x - xs[i - 1] - step) < 1)
      return { y, n: rs.length, adjacent, x0: xs[0], x1: xs[xs.length - 1] }
    })
    // a row continues the one above it: only the last row may be short, and it starts under the first row's first card
    const level = shape.every((r) => r.adjacent) && shape.slice(0, -1).every((r) => r.n === shape[0].n)
    const under = shape.every((r) => Math.abs(r.x0 - shape[0].x0) < 1)
    ok(`${label}: ${s} (${members.length}) level`, level && under, JSON.stringify(shape.map((r) => `${r.n}@y${r.y}x${Math.round(r.x0)}${r.adjacent ? "" : " GAP"}`)))
  }
}

// ---------- camera ----------

const flyTo = async (id, zoom) => {
  await page.evaluate(([i, z]) => window.__surface.flyTo(window.__surface.targetOf(i), z), [id, zoom])
  await settle(1500)
}
/** Exactly this zoom, with the card's top 100 px under the middle of the view. */
const look = async (id, z) => {
  await page.evaluate(([i, z]) => {
    const s = window.__surface, t = s.targetOf(i)
    s.restore({ cx: t.x + t.w / 2, cy: t.y + (s.viewport.clientHeight / 2 - 100) / z, lz: Math.log(z) })
  }, [id, z])
  await settle(1500)
}
const screenRect = (id) =>
  page.evaluate((i) => {
    const s = window.__surface, t = s.targetOf(i)
    return t && { x: t.x * s.cam.z + s.cam.x, y: t.y * s.cam.z + s.cam.y, w: t.w * s.cam.z, h: t.h * s.cam.z, z: s.cam.z }
  }, id)
const clipAround = (r, pad = 16, maxH = 260) => {
  const x = Math.max(0, r.x - pad), y = Math.max(0, r.y - pad)
  return { x, y, width: Math.min(1280 - x, r.w + pad * 2), height: Math.min(720 - y, Math.min(r.h, maxH) + pad * 2) }
}
const openCard = async (id) => {
  await page.keyboard.press("Escape")
  await flyTo(id, 0.6)
  const r = await screenRect(id)
  await page.mouse.click(r.x + r.w / 2, r.y + Math.min(r.h / 2, 80))
  await page.waitForSelector("aside[aria-label='Capture details']")
  await settle(1200)
}
const section = () => page.locator("section", { has: page.locator("h3", { hasText: "More pages of this site" }) })
/**
 * While the panel moves to another capture, for `ms`: was the section there in every frame (the same
 * element), and was what it showed marked busy and inert until the new answer came.
 */
const watchSection = (ms) =>
  page.evaluate((ms) => new Promise((done) => {
    const find = () => [...document.querySelectorAll("section")].find((el) => el.querySelector("h3")?.textContent === "More pages of this site")
    const first = find()
    let gone = 0, swapped = 0, busy = 0, inert = 0
    const end = performance.now() + ms
    const tick = () => {
      const el = find()
      if (!el) gone++
      else if (el !== first) swapped++
      const body = el?.querySelector("[aria-busy]")
      if (body) {
        busy++
        if (body.inert) inert++
      }
      if (performance.now() < end) requestAnimationFrame(tick)
      else done({ gone, swapped, busy, inert })
    }
    requestAnimationFrame(tick)
  }), ms)
const toSection = async () => {
  await section().waitFor({ timeout: 8000 }).catch(() => {})
  // its heading at the top of the panel
  await section().evaluate((el) => el.scrollIntoView({ block: "start" })).catch(() => {})
  await settle(400)
}

// ---------- start ----------

await page.goto(base + "/", { waitUntil: "load" })
await page.waitForFunction(() => window.__surface && window.__surface.stats().cards > 0 && window.__surface.stats().pending === 0 && window.__surface.stats().inView > 0, null, { timeout: 30000 })
await settle(1500)
let { list } = await sitesNow()
const caps = list.filter((c) => c.kind === "capture")
const multi = [...new Set(caps.filter((c) => c.pages >= 2).map((c) => c.site))]
console.log("multi-page sites:", multi.join(", ") || "none")

await shot("s1-fit")
await checkGeometry("fit")
const biggest = multi.map((s) => caps.filter((c) => c.site === s)).sort((a, b) => b.length - a.length)[0] ?? []
if (biggest.length) {
  await flyTo(biggest[Math.floor(biggest.length / 2)].id, 1)
  await shot("s2-100")
}

// ---------- the badge, at several zooms ----------

const badged = caps.find((c) => c.pages >= 2 && c.versions < 2) ?? caps.find((c) => c.pages >= 2)
if (badged) {
  for (const z of [0.35, 0.45, 0.6, 1, 1.5, 2.5]) {
    await look(badged.id, z)
    const r = await screenRect(badged.id)
    await shot(`s3-badge-${Math.round(z * 100)}`, clipAround(r, 16, z < 1 ? 200 : 140))
  }
}

// ---------- the versions pill on a card with a badge ----------

const both = caps.find((c) => c.pages >= 2 && c.versions >= 2)
ok("a card has versions and a badge", !!both)
if (both) {
  for (const z of [0.35, 0.45, 0.6, 1, 1.5, 2.5]) {
    await look(both.id, z)
    const r = await screenRect(both.id)
    await page.mouse.move(r.x + r.w / 2, r.y + Math.min(r.h / 2, 120))
    await settle(400)
    const pill = await page.locator("text=/\\d+ versions/").locator("visible=true").boundingBox().catch(() => null)
    // the badge is drawn from 8z to 28.5z below the card's top, at the right; hidden at 0.4 and under
    const badgeBottom = r.y + 28.5 * r.z
    ok(`pill clear of the badge (asked ${Math.round(z * 100)}%)`, r.w < 90 ? !pill : !!pill && (r.z <= 0.4 || pill.y >= badgeBottom), r.w < 90 ? "card too small: no pill, as meant" : pill ? `zoom ${Math.round(r.z * 100)}%: pill top ${Math.round(pill.y - r.y)} px below card top, badge bottom ${Math.round(28.5 * r.z)}` : "no pill")
    await shot(`s4-pill-${Math.round(z * 100)}`, clipAround(r, 16, 140))
  }
  await page.mouse.move(5, 5)
}

// ---------- the panel section, in its states ----------

const pagesOf = (id) => api(`/api/captures/${id}/pages`)
const states = []
for (const c of caps) states.push({ c, p: await pagesOf(c.id) })
const withCandidates = states.find((s) => s.p.links === "read" && s.p.candidates.length && s.p.saved.length)
const unread = states.filter((s) => s.p.links === "unread")
const none = states.find((s) => s.p.links === "read" && !s.p.candidates.length && !s.p.saved.length)

if (withCandidates) {
  await openCard(withCandidates.c.id)
  await toSection()
  await panelShot("s5-panel-candidates")
  const buttons = section().getByRole("button", { name: /^Capture \d+ pages?$/ })
  ok("Capture button reads 0 and is disabled", (await buttons.textContent()) === "Capture 0 pages" && (await buttons.isDisabled()), await buttons.textContent())
  await section().getByRole("checkbox").nth(0).check()
  ok("one ticked: singular", (await buttons.textContent()) === "Capture 1 page")
  await section().getByRole("checkbox").nth(1).check()
  ok("two ticked", (await buttons.textContent()) === "Capture 2 pages" && !(await buttons.isDisabled()))
  await panelShot("s6-panel-ticked")
  // a saved page opens that card, from the keyboard: the section stays, and focus goes to the title
  const first = withCandidates.p.saved[0]
  await section().getByRole("button", { name: new RegExp(first.title ? first.title.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "/") }).first().focus()
  const watching = watchSection(1500)
  await page.keyboard.press("Enter")
  await settle(30)
  await panelShot("s7-opening")
  const seen = await watching
  ok("opening a saved page keeps the section in place, busy and inert until its pages come", seen.gone === 0 && seen.swapped === 0 && seen.busy === seen.inert, JSON.stringify(seen))
  await settle(800)
  const sel = await page.evaluate(() => document.querySelector("aside h2")?.textContent)
  ok("a saved page opens its card in the panel", sel === (first.title || sel), JSON.stringify(sel))
  const focused = await page.evaluate(() => ({ title: !!document.activeElement?.hasAttribute("data-panel-title"), visible: !!document.activeElement?.matches(":focus-visible") }))
  ok("focus is on the panel's title", focused.title, JSON.stringify(focused))
  await panelShot("s7-opened-saved-focus")
  await shot("s7-opened-saved")
  // stepping to the next capture: the section stays while its pages are read
  const stepping = watchSection(1500)
  await page.keyboard.press("ArrowRight")
  const stepped = await stepping
  ok("stepping keeps the section in place, busy and inert until its pages come", stepped.gone === 0 && stepped.swapped === 0 && stepped.busy === stepped.inert, JSON.stringify(stepped))
  await settle(800)
  await panelShot("s7-stepped")
}
for (const [i, s] of unread.entries()) {
  await openCard(s.c.id)
  await toSection()
  await panelShot(`s8-unread-${i}`)
  const find = section().getByRole("button", { name: "Find pages" })
  ok(`unread ${s.c.url}: Find pages shown`, (await find.count()) === 1)
  if (!(await find.count())) continue
  await find.click()
  await settle(150)
  const busy = await section().getByRole("button", { name: "Reading the menu…" }).count()
  await panelShot(`s8-unread-${i}-busy`)
  await page.waitForFunction(() => !document.body.innerText.includes("Reading the menu…"), null, { timeout: 240000 })
  await settle(500)
  await panelShot(`s8-unread-${i}-after`)
  console.log(`     ${s.c.url}: busy shown ${busy ? "yes" : "no"}; after:`, JSON.stringify((await section().innerText()).slice(0, 200)))
}
if (none) {
  await openCard(none.c.id)
  await toSection()
  await panelShot("s9-none-found")
  ok("none found says so", (await section().innerText()).includes("No other pages found in this site's menu."))
}

// ---------- search ----------

await page.keyboard.press("Escape")
await page.keyboard.press("Escape")
await settle(600)
await page.keyboard.press("/")
await settle(400)
await page.locator("[data-slot=command-input]").fill("pricing")
await page.keyboard.press("Enter")
await page.waitForFunction(() => !document.querySelector("[data-busy=true]"), null, { timeout: 30000 })
await settle(2200)
await shot("s10-search")
await page.keyboard.press("Escape")
await settle(1800)
await checkGeometry("after search")

// ---------- adding (changes the library) ----------

const waitJobsDone = async () => {
  await page.waitForFunction(() => !document.querySelector("[data-node^='job:']"), null, { timeout: 300000 })
  await settle(2500)
}
/** Marks the element of each card of a site, so a remount (its picture dropped and loaded again) can be seen. */
const mark = (ids) => page.evaluate((list) => list.forEach((id) => (document.querySelector(`[data-node="${id}"]`).__mark = 1)), ids)
const marked = (ids) => page.evaluate((list) => list.filter((id) => document.querySelector(`[data-node="${id}"]`)?.__mark === 1).length, ids)
/** The most cards in view without a picture, sampled each frame for `ms`. */
const blankMax = (ms) =>
  page.evaluate((ms) => new Promise((done) => {
    let max = 0
    const end = performance.now() + ms
    const tick = () => {
      max = Math.max(max, window.__surface.stats().blank)
      if (performance.now() < end) requestAnimationFrame(tick)
      else done(max)
    }
    requestAnimationFrame(tick)
  }), ms)

if (adding) {
  // pages ticked in the panel of the biggest site: it gets more pages than there are columns
  const target = states.filter((s) => s.p.links === "read" && s.p.candidates.length >= 2).sort((a, b) => b.p.saved.length - a.p.saved.length)[0]
  if (target) {
    const siblings = caps.filter((c) => c.site === target.c.site).map((c) => c.id)
    await openCard(target.c.id)
    await toSection()
    await section().getByRole("checkbox").nth(0).check()
    await section().getByRole("checkbox").nth(1).check()
    await mark(siblings)
    await flyTo(target.c.id, 0.35)
    const blank = blankMax(4000)
    await section().getByRole("button", { name: "Capture 2 pages" }).click()
    await settle(1200)
    await shot("s11-adding")
    ok("adding: no card of the site lost its picture", (await blank) === 0, `most blank in view: ${await blank}`)
    await checkGeometry("while adding")
    await toSection()
    await panelShot("s11-adding-panel")
    await waitJobsDone()
    ok("adding: the site's cards were not remounted", (await marked(siblings)) === siblings.length, `${await marked(siblings)} of ${siblings.length} kept`)
    await shot("s12-added")
    await checkGeometry("after adding")
    await toSection()
    await panelShot("s12-added-panel")
  }

  // a link pasted over the middle of a site's row
  ;({ list } = await sitesNow())
  const row = list.filter((c) => c.kind === "capture" && c.site === biggest[0]?.site)
  if (row.length >= 3) {
    await page.keyboard.press("Escape")
    await settle(600)
    const mid = row[Math.floor(row.length / 2)]
    await flyTo(mid.id, 0.5)
    const r = await screenRect(mid.id)
    await page.mouse.move(r.x + r.w / 2, r.y + r.h / 2)
    await page.evaluate(() => {
      const dt = new DataTransfer()
      dt.setData("text/plain", "https://www.wikipedia.org/")
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }))
    })
    await page.waitForSelector("[data-node^='job:']", { timeout: 15000 })
    await settle(1500)
    await shot("s13-pasted-over-site")
    await checkGeometry("pasted over a site")
    await waitJobsDone()
    await shot("s14-pasted-done")
    await checkGeometry("after the paste")
  }

  // capture again on a card of a site
  ;({ list } = await sitesNow())
  const again = list.find((c) => c.kind === "capture" && c.pages >= 3 && c.versions === 1)
  if (again) {
    await openCard(again.id)
    const before = await page.evaluate((i) => window.__surface.targetOf(i), again.id)
    await page.getByRole("button", { name: /Capture again/ }).click()
    await page.waitForSelector("[data-node^='job:']", { timeout: 15000 })
    await settle(1500)
    const jobId = await page.evaluate(() => document.querySelector("[data-node^='job:']").dataset.node)
    const during = await page.evaluate((j) => window.__surface.targetOf(j), jobId)
    ok("capture again: the job takes the card's place", !!during && Math.abs(during.x - before.x) < 1 && Math.abs(during.y - before.y) < 1, JSON.stringify({ before, during }))
    await shot("s15-capture-again-running")
    await checkGeometry("capture again running")
    await waitJobsDone()
    await shot("s16-capture-again-done")
    await checkGeometry("after capture again")
  }
}

console.log("problems:", problems.length ? problems : "none")
await browser.close()
