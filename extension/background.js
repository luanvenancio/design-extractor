// Hands the address of a tab to the app and tells the cards on the pages how that goes.
// The app makes the capture itself: nothing of the page but its address leaves the browser.
import { keyOf } from "./address.js";

/** Where the app can be: the range of desktop/Shell.cs, then a server run from the source. */
const PORTS = [...Array.from({ length: 20 }, (_, i) => 47390 + i), 3000];
const BUSY = ["looking", "saving"];
const MARKS = { saving: ["…", "#5c5c5c"], waiting: ["…", "#5c5c5c"], handed: ["…", "#5c5c5c"], saved: ["✓", "#3f7d58"], already: ["✓", "#5c5c5c"], failed: ["!", "#a3473f"] };

const states = new Map(); // address -> what its card shows
const cards = new Set(); // { port, key }
const jobs = new Map(); // job id -> { key, since }
let base = null;
let socket = null;
let polling = null;

// ---- the app ----

const ask = async (path, init) => {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(15000), ...init });
  if (response.ok) return response.json();
  const said = await response.json().catch(() => ({}));
  const why = said.error ?? (response.status === 403 ? "Update Design Extractor to save pages from the browser." : `Design Extractor answered with an error (${response.status}).`);
  throw Object.assign(new Error(why), { answered: true });
};
const isApp = async (origin) => {
  const response = await fetch(`${origin}/api/app`, { signal: AbortSignal.timeout(1500) });
  if ((await response.json()).app !== "design-extractor") throw new Error("another program");
  return origin;
};
/** Where the app is, or null when it is not running. The first port in the list wins, not the fastest answer. */
const findApp = async () => {
  if (base) {
    try {
      return await isApp(base);
    } catch {
      base = null;
    }
  }
  for (const attempt of PORTS.map((port) => isApp(`http://127.0.0.1:${port}`).catch(() => null))) {
    base = await attempt;
    if (base) break;
  }
  return base;
};
const dataUrl = async (blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:${blob.type};base64,${btoa(text)}`;
};
/** A page may forbid pictures from elsewhere, so the card is given the picture itself. */
const pictureOf = async (id) => {
  try {
    const response = await fetch(`${base}/api/captures/${id}/image?w=480`, { signal: AbortSignal.timeout(5000) });
    return response.ok ? await dataUrl(await response.blob()) : null;
  } catch {
    return null;
  }
};

// ---- what the cards and the button show ----

const mark = (tabId, [text, color]) => {
  // the tab may be gone by now
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  chrome.action.setBadgeTextColor({ tabId, color: "#ffffff" }).catch(() => {});
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
};
// a tab that goes elsewhere, whose mark the browser takes away, gets none for the page it left
chrome.tabs.onUpdated.addListener((tabId, { status }) => {
  if (status !== "loading") return;
  for (const state of states.values()) if (state.tab === tabId) state.tab = undefined;
  forgetTabs((tab) => tab === tabId);
});
const put = (key, patch) => {
  const state = { ...states.get(key), ...patch, key };
  states.set(key, state);
  for (const card of cards) if (card.key === key) card.port.postMessage(state);
  if (patch.is && MARKS[patch.is] && state.tab !== undefined) mark(state.tab, MARKS[patch.is]);
};
const showCapture = async (key, is, capture, more) =>
  put(key, { is, title: capture.title, at: capture.capturedAt, shot: (await pictureOf(capture.id)) ?? states.get(key)?.shot, ...more });

// ---- captures under way ----

const settle = () => {
  if (jobs.size) return;
  clearInterval(polling);
  polling = null;
  socket?.close();
  socket = null;
};
const finish = async (jobId) => {
  const job = jobs.get(jobId);
  if (!job) return; // told by the socket and by asking
  jobs.delete(jobId);
  try {
    // newest first; a failure comes with the address as it was sent
    const item = (await ask("/api/captures")).data.find((d) => keyOf(d.url) === job.key);
    // nothing newer than the click: the page had not changed, and the library keeps the capture it had
    if (item?.kind === "capture") await showCapture(job.key, "saved", item, { same: item.capturedAt < job.since });
    else put(job.key, { is: "failed", why: item?.reason ?? "It was cancelled in Design Extractor." });
  } catch {
    put(job.key, { is: "handed" });
  }
  settle();
};
const lost = () => {
  // the app was closed; it takes its unfinished captures up again when it opens
  for (const { key } of jobs.values()) put(key, { is: "handed" });
  jobs.clear();
  base = null;
  settle();
};
/** Steps and live pictures come over the socket. Asking as well finds what was missed, and that the app is gone. */
const follow = () => {
  polling ??= setInterval(async () => {
    chrome.storage.local.get("waiting"); // a worker that does not use the browser's own API is stopped after 30 s
    try {
      const open = new Set((await ask("/api/jobs")).data.map((job) => job.jobId));
      for (const id of [...jobs.keys()]) if (!open.has(id)) finish(id);
    } catch {
      lost();
    }
  }, 2000);
  if (socket) return;
  const mine = new WebSocket(`${base.replace("http", "ws")}/ws`);
  socket = mine;
  mine.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const key = jobs.get(message.jobId)?.key;
    if (!key) return;
    if (message.type === "frame") put(key, { shot: `data:image/jpeg;base64,${message.data}`, live: true });
    else if (message.type === "progress") put(key, { step: message.stage });
    else if (message.type === "job" && message.state !== "queued" && message.state !== "running") finish(message.jobId);
  };
  mine.onclose = () => {
    if (socket === mine) socket = null;
  };
};
const send = async (key, url) => {
  const since = Date.now();
  const { jobs: made } = await ask("/api/captures", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls: [url] }) });
  jobs.set(made[0].jobId, { key, since });
  follow();
};

// ---- pages saved while the app is closed ----

const waiting = async () => (await chrome.storage.local.get("waiting")).waiting ?? {};
let turn = Promise.resolve();
/** One change at a time, so two pages saved together do not overwrite each other. */
const changeWaiting = (change) =>
  (turn = turn.then(async () => {
    const list = await waiting();
    change(list);
    await chrome.storage.local.set({ waiting: list });
  }));
/** Tabs are kept with the pages because this worker is stopped, and forgets, long before the app is opened. */
const forgetTabs = async (which) => {
  if (!Object.values(await waiting()).some(({ tab }) => which(tab))) return;
  await changeWaiting((all) => {
    for (const page of Object.values(all)) if (which(page.tab)) delete page.tab;
  });
};
const sendWaiting = async () => {
  const list = Object.entries(await waiting());
  if (!list.length) return chrome.alarms.clear("send");
  if (!(await findApp())) return;
  for (const [key, { url, title, tab }] of list) {
    put(key, { url, title, tab });
    try {
      await send(key, url);
      put(key, { is: "saving", step: null });
    } catch (error) {
      if (!error.answered) return; // closed again: the next alarm tries
      put(key, { is: "failed", why: error.message });
    }
    await changeWaiting((all) => delete all[key]);
  }
};
chrome.alarms.onAlarm.addListener(sendWaiting);
// an alarm may not outlive the browser, and its tabs do not
chrome.runtime.onStartup.addListener(async () => {
  await forgetTabs(() => true);
  if (Object.keys(await waiting()).length) chrome.alarms.create("send", { periodInMinutes: 0.5 });
});

// ---- a click ----

const save = async (tab, { again = false, shot } = {}) => {
  const key = keyOf(tab.url);
  if (BUSY.includes(states.get(key)?.is)) return;
  put(key, { is: "looking", url: tab.url, title: tab.title, tab: tab.id, shot: shot ?? states.get(key)?.shot, live: false, step: null, same: false });
  try {
    if (!(await findApp())) {
      await changeWaiting((all) => (all[key] = { url: tab.url, title: tab.title, tab: tab.id }));
      await chrome.alarms.create("send", { periodInMinutes: 0.5 });
      return put(key, { is: "waiting" });
    }
    if (!again) {
      const known = (await ask("/api/captures")).data.find((d) => d.kind === "capture" && d.url === key);
      if (known) return await showCapture(key, "already", known);
    }
    put(key, { is: "saving" });
    await send(key, tab.url);
  } catch (error) {
    put(key, { is: "failed", why: error.answered ? error.message : "Design Extractor stopped answering." });
  }
};

chrome.action.onClicked.addListener(async (tab) => {
  if (!keyOf(tab.url ?? "")) {
    mark(tab.id, MARKS.failed);
    return chrome.action.setTitle({ tabId: tab.id, title: "Only web pages can be saved" });
  }
  // what the person sees, taken before the card is on it, is there until the capture has a picture of its own
  const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 60 }).catch(() => undefined);
  save(tab, { shot });
  // where the browser lets no extension draw, the mark on the button has to do
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["card.js"] }).catch(() => {});
});

chrome.runtime.onConnect.addListener((port) => {
  const tab = port.sender.tab;
  const card = { port, key: keyOf(port.name) };
  cards.add(card);
  port.onDisconnect.addListener(() => cards.delete(card));
  if (states.has(card.key)) port.postMessage(states.get(card.key));
  // the card carries its address and name: this worker may have been stopped since the click
  port.onMessage.addListener(({ again }) => again && save({ id: tab.id, url: port.name, title: again }, { again: true }));
});
