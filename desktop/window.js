// Runs in the desktop window before the app: gives it its last list and camera, and a title bar.
const host = window.chrome.webview, say = (m) => host.postMessage(m)
const save = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }

window.__native = true

// ---- speed: the first list is the last one seen; everything else waits for the server
let open; const serverUp = new Promise((r) => (open = r))
// What the app knows of the window: when the server is up and, on a first start, how far setting up is.
// Everything the app asks meanwhile is answered later, so a link pasted now is captured when it can be.
const desktop = (window.__desktop = { up: serverUp, setup: SETUP ? { at: "setup", done: 0, total: 0 } : null, again: () => say("again") })
const tellSetup = (s) => { desktop.setup = s; dispatchEvent(new CustomEvent("desktop:setup", { detail: s })) }
const realFetch = window.fetch.bind(window)
let first = true
/** the library answered, and it is empty: there are no pictures to wait for */
let nothingSaved = false
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : (input.url ?? String(input))
  if (!url.startsWith("/api")) return realFetch(input, init)
  const list = url === "/api/captures" && (init?.method ?? "GET") === "GET"
  if (list && first) {
    first = false
    const kept = localStorage.getItem("n:list")
    if (kept) return new Response(kept, { headers: { "content-type": "application/json" } })
    if (SETUP) { nothingSaved = true; return new Response('{"meta":{"count":0},"data":[]}', { headers: { "content-type": "application/json" } }) }
  }
  await serverUp
  const res = await realFetch(input, init)
  if (list && res.ok) res.clone().text().then((t) => { save("n:list", t); nothingSaved = t.includes('"data":[]') })
  return res
}

// the camera starts where it was left, unless that shows nothing: it may have been on a set that is closed now
const inSight = ({ cam, targets, viewport: v }) => [...targets].some(([id, t]) => !id.startsWith("label:") && (t.x + t.w) * cam.z + cam.x > 0 && t.x * cam.z + cam.x < v.clientWidth && (t.y + t.h) * cam.z + cam.y > 0 && t.y * cam.z + cam.y < v.clientHeight)
let S = null
Object.defineProperty(window, "__surface", { configurable: true, get: () => S, set(s) {
  S = s
  const jump = s.jumpTo.bind(s), cam = read("n:cam")
  s.jumpTo = (r) => { s.jumpTo = jump; if (cam) { Object.assign(s.cam, cam); s.applyCam() } if (!cam || !inSight(s)) jump(r) }
  watchReady()
} })

const quiet = () => S && S.stats().cards && !S.fly && !S.zoom && !S.inertia && !S.drag && !document.querySelector("aside[aria-label='Capture details'],[role=dialog],[data-slot=popover-content],[data-sonner-toast]") && document.activeElement?.tagName !== "INPUT"
let wasClean = null
setInterval(() => { const q = !!quiet(); if (q) save("n:cam", JSON.stringify(S.cam)); if (q !== wasClean) say((wasClean = q) ? "clean" : "busy") }, 400)

function watchReady() {
  const t0 = performance.now()
  const look = () => {
    const s = S.stats()
    const waited = performance.now() - t0
    const done = (nothingSaved && !s.cards) || (s.inView && !s.blank && !s.pending)
    // over the picture of the last time, the change is not seen if the canvas is complete; with none
    // to show, the cards' shapes are better than nothing and their pictures come in one by one
    if (done || (s.cards && !PICTURE) || waited > (PICTURE ? 1200 : 4000)) return requestAnimationFrame(() => requestAnimationFrame(() => say("ready")))
    setTimeout(look, 16)
  }
  look()
}

const style = new CSSStyleSheet(); style.replaceSync(CSS); document.adoptedStyleSheets = [style]
const icon = (d) => `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"><path d="${d}"/></svg>`
addEventListener("DOMContentLoaded", () => {
  const bar = document.createElement("div")
  bar.className = "n-bar"
  bar.innerHTML = `<i class="n-top"></i><b>Design Extractor</b><nav><button data-do="min" aria-label="Minimize">${icon("M0 5.5h10")}</button><button data-do="max" aria-label="Maximize">${icon("M.5 .5h9v9h-9z")}</button><button data-do="close" aria-label="Close">${icon("M0 0l10 10M10 0L0 10")}</button></nav>`
  document.documentElement.dataset.native = ""
  document.body.prepend(bar)
  bar.querySelector("nav").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) say(b.dataset.do) })
  bar.querySelector(".n-top").addEventListener("pointerdown", (e) => { e.preventDefault(); say("top") })
  say("hello")
})

host.addEventListener("message", ({ data }) => {
  if (data === "up") { if (desktop.setup) tellSetup(null); open() }
  else if (data === "setup:stopped") tellSetup({ at: "setup-stopped" })
  else if (data.startsWith("setup:")) { const [done, total] = data.slice(6).split("/").map(Number); tellSetup({ at: "setup", done, total }) }
  else if (data === "blur" || data === "focus") document.documentElement.toggleAttribute("data-away", data === "blur")
  else if (data === "max" || data === "normal") document.documentElement.toggleAttribute("data-max", data === "max")
  else if (data === "summon") { const f = document.querySelector("[data-slot=command-input]"); f?.focus(); f?.select?.() }
})
