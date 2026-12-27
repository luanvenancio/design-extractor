// The card in the corner of the page: a picture, the page's name and one line on how it goes. It leaves by itself.
// Put there again by the next click, so it takes the place of one that is still there.
(() => {
  globalThis.designExtractorLeave?.();

  const AWAY = "translateY(-8px) scale(.98)";
  const STAYS = { saved: 2500, already: 5000, waiting: 5000, handed: 5000, failed: 8000 };
  const STEPS = {
    loading: [0.15, "Opening the page"],
    loaded: [0.35, "Opening the page"],
    scrolling: [0.5, "Reading the page"],
    extracting: [0.7, "Reading the design"],
    screenshot: [0.8, "Taking the picture"],
    saving: [0.9, "Saving"],
    reading: [0.95, "Saving"],
  };

  const host = document.createElement("div");
  // a page's own rules must not reach it
  const style = (rules) => { for (const [name, value] of Object.entries(rules)) host.style.setProperty(name, value, "important"); };
  style({ all: "initial", position: "fixed", "z-index": "2147483647", top: "16px", right: "16px", "color-scheme": "dark" });
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    .card { box-sizing: border-box; width: 288px; padding: 6px; border-radius: 14px; background: #1b1b1b; color: #ebebeb; text-align: left;
      font: 13px/18px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; -webkit-font-smoothing: antialiased; box-shadow: 0 0 0 1px #ffffff1f, 0 12px 32px #0006;
      opacity: 0; transform: ${AWAY}; transform-origin: top right; transition: opacity 180ms cubic-bezier(.23,1,.32,1), transform 180ms cubic-bezier(.23,1,.32,1); }
    .card.in { opacity: 1; transform: none; }
    .card * { box-sizing: border-box; }
    .shot { position: relative; height: 172px; border-radius: 8px; overflow: hidden; background: #232323; }
    .shot img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: top; opacity: 0; transition: opacity 200ms cubic-bezier(.23,1,.32,1); }
    .shot img.on { opacity: 1; }
    .shot.dim img.on { opacity: .45; }
    .shot::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px #ffffff1a; }
    .line { position: absolute; z-index: 1; left: 0; right: 0; bottom: 0; height: 2px; background: #ebebeb; transform: scaleX(0); transform-origin: left; opacity: 0;
      transition: transform 600ms cubic-bezier(.23,1,.32,1), opacity 200ms; }
    .text { padding: 10px 6px 6px; }
    .title { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .row { display: flex; align-items: baseline; gap: 8px; }
    .say { flex: 1; min-width: 0; min-height: 18px; color: #a6a6a6; overflow-wrap: anywhere; }
    button { all: unset; flex: none; padding: 3px 8px; margin: -3px -2px; border-radius: 6px; background: #2c2c2c; color: #ebebeb; cursor: default; transition: background-color 120ms, transform 120ms; }
    button:hover { background: #3d3d3d; }
    button:active { transform: scale(.97); }
    button:focus-visible { outline: 2px solid #7aa2e0; outline-offset: 1px; }
    [hidden] { display: none !important; }
    @media (prefers-reduced-motion: reduce) { .card { transform: none !important; } .card, .card * { transition-duration: 1ms !important; } }
  </style>
  <div class="card">
    <div class="shot"><div class="line"></div></div>
    <div class="text"><div class="title"></div><div class="row"><div class="say" role="status"></div><button type="button" hidden></button></div></div>
  </div>`;
  const $ = (selector) => root.querySelector(selector);
  const card = $(".card"), shot = $(".shot"), line = $(".line"), button = $("button");

  const ago = (time) => {
    const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
    const days = Math.round((midnight(Date.now()) - midnight(time)) / 864e5);
    if (days < 1) return "today";
    if (days === 1) return "yesterday";
    return days < 30 ? `${days} days ago` : `on ${new Date(time).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}`;
  };
  const SAY = {
    looking: () => "Looking in your library",
    saving: (s) => STEPS[s.step]?.[1] ?? "Sent to Design Extractor",
    saved: (s) => (s.same ? "No changes since the last capture" : "Saved"),
    already: (s) => `Saved ${ago(s.at)}`,
    waiting: () => "Design Extractor is closed. This will be saved when you open it.",
    handed: () => "Design Extractor was closed. It finishes this when you open it.",
    failed: (s) => s.why,
  };

  let wanted = null;
  /** The new picture comes over the old one, which goes once it is covered. Live ones follow fast, so those just replace. */
  const picture = (src, live) => {
    if (!src || src === wanted) return;
    wanted = src;
    const image = new Image();
    image.alt = "";
    image.src = src;
    image.decode().then(() => {
      if (wanted !== src) return;
      const old = [...shot.querySelectorAll("img")];
      if (live && old.length) image.style.transition = "none";
      line.before(image);
      image.offsetWidth; // so it starts from invisible
      image.classList.add("on");
      setTimeout(() => old.forEach((o) => o.remove()), live ? 0 : 220);
    }, () => {});
  };

  let state = null, stay = 0, over = false, timer = 0;
  const wait = () => {
    clearTimeout(timer);
    if (stay && !over) timer = setTimeout(leave, stay);
  };
  const show = (next) => {
    state = next;
    const busy = next.is === "looking" || next.is === "saving";
    picture(next.shot, next.live && busy);
    shot.classList.toggle("dim", ["waiting", "handed", "failed"].includes(next.is) || (busy && !next.live));
    line.style.opacity = next.is === "saving" ? 1 : 0;
    line.style.transform = `scaleX(${next.is === "saving" ? (STEPS[next.step]?.[0] ?? 0.05) : next.is === "saved" ? 1 : 0})`;
    $(".title").textContent = next.title || next.key;
    // only when it changes, or a screen reader says it again with every live picture
    const say = SAY[next.is]?.(next) ?? "";
    if ($(".say").textContent !== say) $(".say").textContent = say;
    button.hidden = next.is !== "already" && next.is !== "failed";
    button.textContent = next.is === "failed" ? "Try again" : "Capture again";
    const time = STAYS[next.is] ?? 0;
    if (time !== stay || !busy) { stay = time; wait(); }
  };

  const address = location.href;
  let port = null;
  const connect = () => {
    port = chrome.runtime.connect({ name: address });
    port.onMessage.addListener(show);
    // the browser stops the worker when nothing is under way; a card still waiting for word would wait for ever
    port.onDisconnect.addListener(() => { port = null; if (stay === 0) leave(); });
  };
  const leave = () => {
    clearTimeout(timer);
    port?.disconnect();
    removeEventListener("keydown", onKey, true);
    if (globalThis.designExtractorLeave === leave) globalThis.designExtractorLeave = undefined;
    card.classList.remove("in");
    setTimeout(() => host.remove(), 180);
  };
  const onKey = (event) => { if (event.key === "Escape") leave(); };

  button.addEventListener("click", () => {
    if (!port) connect();
    port.postMessage({ again: state.title || state.key });
  });
  host.addEventListener("pointerenter", () => { over = true; wait(); });
  host.addEventListener("pointerleave", () => { over = false; wait(); });
  addEventListener("keydown", onKey, true);
  globalThis.designExtractorLeave = leave;
  document.documentElement.append(host);
  connect();
  requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add("in")));
})();
