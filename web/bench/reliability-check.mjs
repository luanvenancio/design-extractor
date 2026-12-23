// What must hold when things go wrong, against a fake API, so no server or library is needed.
// usage: bunx vite --port 5199   then, from web/:   node bench/reliability-check.mjs
import { chromium } from "playwright"

const BASE = process.env.UI_URL ?? "http://localhost:5199/"
const cap = (id, title) => ({ kind: "capture", id, url: `https://${id}.com/`, site: `${id}.com`, title, pageType: "docs", status: "complete", capturedAt: 1e12, firstCapturedAt: 1e12, versions: 2, pages: 1, width: 1280, height: 1600, scale: 1 })
const items = [cap("alpha", "Alpha"), cap("beta", "Beta"), cap("gamma", "Gamma")]
const failure = { kind: "failure", id: "f1", url: "https://bad.com/", site: "bad.com", attemptedAt: 1e12, errorType: "timeout", reason: "Timed out" }
const detail = (id) => ({ id, url: `https://${id}.com/`, urlRaw: "", title: id, note: "", capturedAt: 1e12, durationMs: 1, httpStatus: 200, status: "complete", reasons: [], screenshot: { width: 1280, height: 1600, scale: 1 }, signals: null, palette: null, tags: [] })
const list = (data) => (r) => r.fulfill({ json: { meta: { pending: 0 }, data } })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const browser = await chromium.launch({ channel: "msedge", headless: true })
/** `api` answers "METHOD /path" patterns its own way; everything else gets an ordinary answer. */
async function open(api = {}, onSocket = () => {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.routeWebSocket(/\/ws$/, onSocket)
  await page.route("**/api/**", (r) => {
    const u = new URL(r.request().url())
    const p = u.pathname
    for (const [match, answer] of Object.entries(api)) if (new RegExp(match).test(`${r.request().method()} ${p}`)) return answer(r)
    if (p === "/api/captures") return list(items)(r)
    if (p === "/api/facets") return r.fulfill({ json: { fonts: [], colors: [] } })
    if (p === "/api/jobs") return r.fulfill({ json: { data: [] } })
    if (p.endsWith("/history")) return r.fulfill({ json: { url: "", count: 2, limit: 9, versions: [] } })
    if (p.endsWith("/pages")) return r.fulfill({ json: { links: "read", saved: [], candidates: [] } })
    if (p.endsWith("/brief")) return r.fulfill({ body: "BRIEF " + u.search })
    const one = p.match(/^\/api\/captures\/(\w+)$/)
    return one ? r.fulfill({ json: detail(one[1]) }) : r.fulfill({ status: 404, body: "" })
  })
  await page.goto(BASE)
  await sleep(900)
  return page
}
const select = async (page, id) => {
  await page.evaluate((i) => window.__surface.onNodeClick(i), id)
  await sleep(600)
}
const title = (page) => page.locator("[data-panel-title]").textContent({ timeout: 1000 }).catch(() => null)
const askDelete = async (page) => {
  await page.getByRole("button", { name: "Delete" }).click()
  await sleep(300)
}

let failed = 0
const check = (what, ok, seen) => {
  if (!ok) failed++
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `  (saw ${JSON.stringify(seen)})`}`)
}

{
  const p = await open()
  await select(p, "alpha")
  await askDelete(p)
  await p.keyboard.press("ArrowRight")
  await sleep(400)
  check("arrows do not step behind the Delete dialog", (await title(p)) === "Alpha" && (await p.getByRole("dialog").count()) === 1, await title(p))
  await p.keyboard.press("Escape")
  await sleep(400)
  check("Escape closes the dialog and leaves the panel", (await title(p)) === "Alpha" && (await p.getByRole("dialog").count()) === 0, await title(p))
  await p.keyboard.press("ArrowRight")
  await sleep(400)
  check("arrows step again once it is closed", (await title(p)) === "Beta", await title(p))
  await p.keyboard.press("Escape")
  await sleep(400)
  check("Escape then closes the panel", (await title(p)) === null, await title(p))
}
{
  const p = await open({ "GET .*/history": () => {} })
  await select(p, "alpha")
  await askDelete(p)
  const said = await p.getByRole("dialog").innerText()
  check("with the history not in yet, the dialog still knows there are other versions", said.includes("Delete this version?") && !said.includes("only capture"), said)
}
{
  const p = await open({ "GET /api/captures$": list([null]) })
  const said = await p.locator("body").innerText()
  check("a rendering error says so and offers to reload", said.includes("Something broke") && (await p.getByRole("button", { name: "Reload" }).count()) === 1, said.slice(0, 80))
}
{
  const p = await open({ "POST /api/captures$": (r) => r.abort() })
  await p.locator("input").fill("one.com two.com")
  await p.keyboard.press("Enter")
  await sleep(600)
  const left = await p.locator("input").inputValue()
  check("links the server did not take stay in the bar", left === "one.com two.com", left)
}
for (const [button, route] of [["Try again", "POST .*/retry"], ["Remove", "DELETE /api/failures/"]]) {
  const p = await open({ "GET /api/captures$": list([failure]), [route]: (r) => r.fulfill({ status: 500 }) })
  await select(p, "f1")
  await p.getByRole("button", { name: button, exact: true }).click()
  await sleep(600)
  const said = await p.locator("[data-sonner-toast]").allInnerTexts()
  const still = await p.getByText("This capture failed.").count()
  check(`a refused "${button}" says so and keeps the panel`, said.length === 1 && still === 1, { said, still })
}
{
  const p = await open({
    "GET .*/brief": async (r) => {
      const q = new URL(r.request().url()).search
      if (q.includes("discuss")) await sleep(1500)
      await r.fulfill({ body: "BRIEF " + q })
    },
  })
  await select(p, "alpha")
  await p.getByRole("button", { name: "Send to AI" }).click()
  await sleep(500)
  const copy = p.getByRole("button", { name: "Copy text" })
  await p.getByRole("button", { name: "Discuss this design" }).click()
  await sleep(200)
  check("Copy text waits for the option chosen", await copy.isDisabled(), "enabled")
  await sleep(2000)
  check("and comes back with it", (await copy.isEnabled()) && (await p.locator("pre").innerText()).includes("discuss"), await p.locator("pre").innerText())
}
{
  const p = await open({ "GET .*/brief": (r) => r.fulfill({ status: 500 }) })
  await select(p, "alpha")
  await p.getByRole("button", { name: "Send to AI" }).click()
  await sleep(500)
  check("an error message cannot be copied as the text", await p.getByRole("button", { name: "Copy text" }).isDisabled(), "enabled")
}

{
  let down = true
  const p = await open({ "GET /api/captures$": (r) => (down ? r.fulfill({ status: 500 }) : list(items)(r)) })
  const said = await p.locator("body").innerText()
  check("a library that did not load is not shown as empty", said.includes("Could not load your library") && !said.includes("Paste a link anywhere"), said.slice(0, 120))
  down = false
  await sleep(9000)
  const cards = await p.locator('[data-node="alpha"]').count()
  check("and is loaded again without being asked", cards === 1 && !(await p.locator("body").innerText()).includes("Could not load"), cards)
}
{
  let socket
  let answer = null
  const p = await open({ "GET /api/captures$": (r) => (answer ?? list(items))(r) }, (ws) => (socket = ws))
  const finished = (jobId) => socket.send(JSON.stringify({ type: "job", jobId, url: "https://x.com/", site: "x.com", state: "done" }))
  // the first of two refreshes answers last, with what was true before the second was asked
  answer = async (r) => {
    answer = list([items[0]])
    await sleep(1500)
    await list(items)(r)
  }
  finished("j1")
  await sleep(500)
  finished("j2")
  await sleep(2000)
  const beta = await p.locator('[data-node="beta"]').count()
  check("a slow older list does not replace a newer one", beta === 0, beta)
}

// a real picture, large enough on screen to see whether a card is drawn
const red = Buffer.from(
  await (await browser.newPage()).evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 1280, height: 1600 })
    const g = c.getContext("2d")
    g.fillStyle = "#ff0000"
    g.fillRect(0, 0, c.width, c.height)
    return c.toDataURL("image/png").split(",")[1]
  }),
  "base64"
)
const picture = (r) => r.fulfill({ body: red, contentType: "image/png" })
const oneCard = list([items[0]])
/** The colour in the middle of the card, after flying to it. */
const cardColour = async (p) => {
  const at = await p.evaluate(() => {
    const s = window.__surface
    const t = s.targetOf("alpha")
    return { x: (t.x + t.w / 2) * s.cam.z + s.cam.x, y: (t.y + t.w / 2) * s.cam.z + s.cam.y }
  })
  const png = await p.screenshot({ clip: { x: at.x, y: at.y, width: 1, height: 1 } })
  return p.evaluate(async (b) => {
    const image = await createImageBitmap(await (await fetch("data:image/png;base64," + b)).blob())
    const c = new OffscreenCanvas(1, 1).getContext("2d")
    c.drawImage(image, 0, 0)
    const [r, g] = c.getImageData(0, 0, 1, 1).data
    return r > 200 && g < 60 ? "drawn" : "blank"
  }, png.toString("base64"))
}

{
  let down = true
  const p = await open({ "GET /api/captures$": oneCard, "GET .*/image": (r) => (down ? r.fulfill({ status: 500 }) : picture(r)) })
  await sleep(1500)
  down = false
  await sleep(6000)
  const seen = await cardColour(p)
  check("a picture that failed to load is asked for again", seen === "drawn", seen)
}
{
  const old = { ...cap("old", "Old version"), older: true }
  const p = await open({
    "GET /api/search": (r) => r.fulfill({ json: { data: [{ id: "old", score: 1 }] } }),
    "GET /api/sections": (r) => r.fulfill({ json: { data: [] } }),
    "GET /api/captures$": (r) => list(new URL(r.request().url()).searchParams.get("ids") ? [old] : items)(r),
    "DELETE /api/captures/old": (r) => r.fulfill({ status: 204 }),
  })
  await p.locator("input").fill("zzz")
  await p.keyboard.press("Enter")
  await sleep(1200)
  const found = await p.locator('[data-node="old"]').count()
  await select(p, "old")
  await askDelete(p)
  await p.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await sleep(1200)
  const left = await p.locator('[data-node="old"]').count()
  check("a deleted older version leaves the search results", found === 1 && left === 0, { found, left })
}
{
  const p = await open({ "POST /api/captures$": () => {} })
  const paste = (link) =>
    p.evaluate((text) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData("text", text)
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }))
    }, link)
  await paste("one.com")
  await sleep(200)
  await paste("two.com")
  await sleep(400)
  const said = await p.locator("[data-sonner-toast]").allInnerTexts()
  check("links pasted while others are being sent are not dropped in silence", said.some((t) => t.includes("Still adding")), said)
}
{
  const p = await open({ "GET .*/screenshot": (r) => r.fulfill({ status: 500, body: "{}" }) })
  let downloads = 0
  p.on("download", () => downloads++)
  await select(p, "alpha")
  await p.getByRole("button", { name: "Send to AI" }).click()
  await sleep(500)
  await p.getByRole("button", { name: "Download all" }).click()
  await sleep(800)
  const said = await p.locator("[data-sonner-toast]").allInnerTexts()
  check("a download with a missing screenshot is not saved", downloads === 0 && said.some((t) => t.includes("did not work")), { downloads, said })
}
{
  const p = await open({ "GET /api/captures$": oneCard, "GET .*/image": picture })
  await sleep(1500)
  const before = await cardColour(p)
  await p.evaluate(async () => {
    const canvas = document.querySelector("canvas.cv-gpu")
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")).getExtension("WEBGL_lose_context")
    gl.loseContext()
    await new Promise((r) => setTimeout(r, 500))
    gl.restoreContext()
  })
  await sleep(3000)
  const after = await cardColour(p)
  check("cards are drawn again after the graphics context is lost", before === "drawn" && after === "drawn", { before, after })
}

await browser.close()
{
  const bare = await chromium.launch({ channel: "msedge", headless: true, args: ["--disable-3d-apis"] })
  const p = await bare.newPage()
  await p.routeWebSocket(/\/ws$/, () => {})
  await p.route("**/api/**", (r) => (new URL(r.request().url()).pathname === "/api/captures" ? list(items)(r) : r.fulfill({ json: { data: [], fonts: [], colors: [] } })))
  await p.goto(BASE)
  await sleep(2500)
  const said = await p.locator("body").innerText()
  check("without WebGL the canvas says why it is empty", said.includes("could not draw the canvas"), said.slice(0, 100))
  await bare.close()
}
console.log(failed ? `${failed} failed` : "all passed")
process.exitCode = failed ? 1 : 0
