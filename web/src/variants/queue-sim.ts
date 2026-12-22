// Simulated bookmark import: 500 links, nothing is sent to the server.
import { useCallback, useEffect, useState } from "react"

export type Link = { url: string; host: string; path: string }
export type Sim = { paused: boolean; /** newest first */ saved: Link[]; total: number; done: number; failed: number; running: Link[]; waiting: Link[]; failures: { link: Link; reason: string }[] }

const SITES: [string, number, string[]][] = [
  ["linear.app", 46, ["features", "method", "changelog", "customers"]],
  ["stripe.com", 41, ["payments", "billing", "press", "sessions"]],
  ["vercel.com", 33, ["home", "templates", "blog", "ai"]],
  ["godly.website", 29, ["website", "websites", "archive"]],
  ["figma.com", 27, ["community/file/design-system-kit-for-product-teams", "config", "blog"]],
  ["framer.com", 22, ["gallery", "templates", "academy"]],
  ["rauno.me", 14, ["craft", "craft/interaction-design"]],
  ["www.apple.com", 13, ["iphone", "macbook-pro", "vision-pro"]],
  ["raycast.com", 12, ["pro", "store", "changelog"]],
  ["arc.net", 9, ["max", "developers"]],
]
const SMALL = ["teenage.engineering", "family.co", "amie.so", "cron.com", "read.cv", "posthog.com", "resend.com", "clerk.com", "supabase.com", "fey.com", "mercury.com", "ramp.com", "pitch.com", "height.app", "campsite.com", "daylightcomputer.com", "nothing.tech", "panic.com", "basement.studio", "locomotive.ca", "studiofreight.com", "obys.agency", "readymag.com", "are.na", "cosmos.so", "mobbin.com", "savee.com", "minimal.gallery", "land-book.com", "typewolf.com", "klim.co.nz", "pangrampangram.com", "dinamo.us", "vitsoe.com", "leica-camera.com", "aesop.com", "ssense.com", "bang-olufsen.com", "polestar.com", "rivian.com"]

function makeLinks(): Link[] {
  const link = (host: string, path: string): Link => ({ host: host.replace(/^www\./, ""), path, url: `https://${host}/${path}` })
  const big = SITES.flatMap(([host, n, paths]) => Array.from({ length: n }, (_, i) => link(host, `${paths[i % paths.length]}${i >= paths.length ? `/${i}` : ""}`)))
  const small = Array.from({ length: 500 - big.length }, (_, i) => link(SMALL[i % SMALL.length]!, i < SMALL.length ? "" : `work/${i}`))
  // a fixed shuffle: bookmarks are not sorted by site
  return [...big, ...small].map((l, i) => [(i * 211) % 500, l] as const).sort((a, b) => a[0] - b[0]).map(([, l]) => l)
}

const REASONS = ["The page took too long to load.", "The address could not be found.", "The site answered 403."]

function start(): Sim {
  const all = makeLinks()
  return { ...EMPTY, total: all.length, waiting: all }
}

const EMPTY: Sim = { paused: false, saved: [], total: 0, done: 0, failed: 0, running: [], waiting: [], failures: [] }
const toLink = (url: string): Link => {
  const u = new URL(/^https?:/i.test(url) ? url : `https://${url}`)
  return { url: u.href, host: u.hostname.replace(/^www\./, ""), path: u.pathname.slice(1) }
}
const enqueue = (s: Sim, links: Link[]): Sim => {
  const waiting = [...s.waiting, ...links]
  const free = Math.max(0, 3 - s.running.length)
  return { ...s, total: s.total + links.length, running: [...s.running, ...waiting.slice(0, free)], waiting: waiting.slice(free) }
}

/** One capture finishes every few seconds and the next one starts. */
export function useSim() {
  const [sim, setSim] = useState(EMPTY)
  const send = useCallback((urls: string[]) => setSim((s) => enqueue(s, urls.map(toLink))), [])
  const sendMany = useCallback(() => setSim((s) => enqueue(s, start().waiting)), [])
  const sendFew = useCallback(() => setSim((s) => enqueue(s, makeLinks().slice(0, 6))), [])
  const pause = useCallback(() => setSim((s) => ({ ...s, paused: !s.paused })), [])
  const retry = useCallback((l: Link) => setSim((s) => enqueue({ ...s, total: s.total - 1, failed: s.failed - 1, failures: s.failures.filter((f) => f.link !== l) }, [l])), [])
  const remove = useCallback((l: Link) => setSim((s) => ({ ...s, total: s.total - 1, failed: s.failed - 1, failures: s.failures.filter((f) => f.link !== l) })), [])
  const clear = useCallback(() => setSim(EMPTY), [])
  useEffect(() => {
    let n = 0
    const t = window.setInterval(() => {
      n++
      setSim((s) => {
        const next = s.waiting[0]
        if (!s.running.length || s.paused) return s
        const out = n % s.running.length
        const fails = n % (s.total < 20 ? 4 : 11) === 0
        return { ...s, saved: fails ? s.saved : [s.running[out]!, ...s.saved].slice(0, 6), done: s.done + (fails ? 0 : 1), failed: s.failed + (fails ? 1 : 0), failures: fails ? [...s.failures, { link: s.running[out]!, reason: REASONS[0]! }] : s.failures, running: next ? s.running.map((l, i) => (i === out ? next : l)) : s.running.filter((_, i) => i !== out), waiting: s.waiting.slice(1) }
      })
    }, 2500)
    return () => clearInterval(t)
  }, [])
  return { sim, send, sendMany, sendFew, pause, retry, remove, clear }
}
