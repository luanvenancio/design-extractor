// Runs in the desktop window before the app: gives it its last list and camera, and a title bar.
const host = window.chrome.webview, say = (m) => host.postMessage(m)
const save = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }

window.__native = true

// ---- speed: the first list is the last one seen; everything else waits for the server
let open; const serverUp = new Promise((r) => (open = r))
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
  }
  await serverUp
  const res = await realFetch(input, init)
  if (list && res.ok) res.clone().text().then((t) => { save("n:list", t); nothingSaved = t.includes('"data":[]') })
  return res
}

// the camera starts where it was left
let S = null
Object.defineProperty(window, "__surface", { configurable: true, get: () => S, set(s) {
  S = s
  const jump = s.jumpTo.bind(s), cam = read("n:cam")
  s.jumpTo = (r) => { s.jumpTo = jump; if (!cam) return jump(r); Object.assign(s.cam, cam); s.applyCam() }
  watchReady()
} })

const quiet = () => S && S.stats().cards && !S.fly && !S.zoom && !S.inertia && !S.drag && !document.querySelector("aside[aria-label='Capture details'],[role=dialog],[data-slot=popover-content],[data-sonner-toast]") && document.activeElement?.tagName !== "INPUT"
let wasClean = null
setInterval(() => { const q = !!quiet(); if (q) save("n:cam", JSON.stringify(S.cam)); if (q !== wasClean) say((wasClean = q) ? "clean" : "busy") }, 400)

// The bar's light and glass are prepared by the graphics card the first time they are drawn, which
// held the first click for up to 300 ms. They are drawn once here, under the start picture, and
// the result stays on disk: only the first start after an update of the browser engine does this.
async function warm() {
  if (localStorage.getItem("n:warm") === navigator.userAgent) return
  // until the frames come at an even pace again, which is when the graphics card has caught up
  const settled = () => new Promise((r) => { let even = 0, p = performance.now(); const t0 = p; const f = (t) => { even = t - p < 20 ? even + 1 : 0; p = t; even > 40 || t - t0 > 1500 ? r() : requestAnimationFrame(f) }; requestAnimationFrame(f) })
  const field = document.querySelector("[data-slot=command-input]")
  if (!field) return
  for (let i = 0; i < 2; i++) {
    window.dispatchEvent(new PointerEvent("pointerdown")) // as a click opens it: with its motion
    field.focus()
    await settled()
    field.blur()
    await settled()
  }
  save("n:warm", navigator.userAgent)
}

function watchReady() {
  const t0 = performance.now()
  const look = () => {
    const s = S.stats()
    // a first start is shown at once: preparing the bar would only make it longer
    if (nothingSaved && !s.cards) return requestAnimationFrame(() => requestAnimationFrame(() => say("ready")))
    if ((!s.cards && performance.now() - t0 > 4000) || (s.inView && !s.blank && !s.pending)) return warm().then(() => say("ready"))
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
  if (data === "up") open()
  else if (data === "blur" || data === "focus") document.documentElement.toggleAttribute("data-away", data === "blur")
  else if (data === "max" || data === "normal") document.documentElement.toggleAttribute("data-max", data === "max")
  else if (data === "summon") { const f = document.querySelector("[data-slot=command-input]"); f?.focus(); f?.select?.() }
})
