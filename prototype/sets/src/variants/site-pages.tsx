// THROWAWAY prototype: variants of "more pages of this site". Active only with ?__variant= in the URL.
import { useEffect, useState } from "react"
import { createPortal } from "react-dom"

import { Button } from "@/components/ui/button"
import { imageBase, type SitePages as Pages } from "@/lib/api"
import "./picker.css"

export const VARIANTS = [
  ["list", "List"],
  ["grouped", "Grouped"],
  ["pictures", "Pictures"],
] as const

const read = () => new URLSearchParams(location.search).get("__variant")

export function useVariant() {
  const [v, setV] = useState(read)
  const [hidden, setHidden] = useState(false)
  const set = (next: string) => {
    const url = new URL(location.href)
    url.searchParams.set("__variant", next)
    history.replaceState(history.state, "", url)
    setV(next)
  }
  useEffect(() => {
    if (!v) return
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      if ((e.target as HTMLElement).closest?.("input,textarea,select,[contenteditable]")) return
      if (e.key.toLowerCase() === "h") return setHidden((h) => !h)
      const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0
      if (!step) return
      // before the panel's own arrows, which step between captures
      e.preventDefault()
      e.stopPropagation()
      const at = VARIANTS.findIndex(([id]) => id === v)
      set(VARIANTS[(at + step + VARIANTS.length) % VARIANTS.length]![0])
    }
    window.addEventListener("keydown", key, true)
    return () => window.removeEventListener("keydown", key, true)
  }, [v])
  const picker =
    v && !hidden
      ? createPortal(
          <nav className="variant-picker" aria-label="Variants">
            <div className="variant-picker-group" role="group" aria-labelledby="variants-structure">
              <span className="variant-picker-heading" id="variants-structure">
                <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v4a3 3 0 0 0 3 3h7" /><path d="m10 7 3 3-3 3" /></svg>
                Structure
              </span>
              {VARIANTS.map(([id, name]) => (
                <button key={id} type="button" aria-pressed={v === id} onClick={() => set(id)}>
                  {name}
                </button>
              ))}
            </div>
          </nav>,
          document.body
        )
      : null
  return { variant: v, picker }
}

type Props = {
  shown: Pages
  from: string
  ticked: Set<string>
  toggle: (url: string) => void
  setMany: (urls: string[], on: boolean) => void
  open: (id: string) => void
  capture: () => void
  onAdd: (urls: string[]) => Promise<boolean>
  pathOf: (u: string, from: string) => string
}

const ring = "outline-none focus-visible:ring-2 focus-visible:ring-ring"
const row = "flex min-w-0 cursor-pointer items-baseline gap-2.5 rounded-md px-1 py-1 text-[13px] hover:bg-secondary has-focus-visible:ring-2 has-focus-visible:ring-ring"
const box = "relative top-0.5 size-3.5 shrink-0 accent-foreground outline-none"

const sectionOf = (u: string) => {
  if (!URL.canParse(u)) return "Other"
  const parts = new URL(u).pathname.split("/").filter(Boolean)
  return parts.length > 1 ? `/${parts[0]}` : "Top level"
}

/** Saved and offered pages together, under the part of the site they belong to. */
export function Grouped({ shown, from, ticked, toggle, setMany, open, capture, pathOf }: Props) {
  const groups = new Map<string, { saved: Pages["saved"]; offered: Pages["candidates"] }>()
  const at = (u: string) => {
    const k = sectionOf(u)
    if (!groups.has(k)) groups.set(k, { saved: [], offered: [] })
    return groups.get(k)!
  }
  shown.saved.forEach((p) => at(p.url).saved.push(p))
  shown.candidates.forEach((c) => at(c.url).offered.push(c))
  const n = ticked.size
  return (
    <>
      {[...groups].map(([name, g]) => {
        const urls = g.offered.map((c) => c.url)
        const all = urls.length > 0 && urls.every((u) => ticked.has(u))
        return (
          <div key={name}>
            <div className="mb-1 flex items-center text-xs text-muted-foreground">
              <span>{name}</span>
              {urls.length > 1 && (
                <button className={`ml-auto rounded px-1 hover:text-foreground ${ring}`} onClick={() => setMany(urls, !all)}>
                  {all ? "Clear" : `Select all ${urls.length}`}
                </button>
              )}
            </div>
            <ul className="-mx-1 flex flex-col">
              {g.saved.map((p) => (
                <li key={p.id}>
                  <button onClick={() => open(p.id)} className={`flex w-full items-baseline gap-2.5 rounded-md px-1 py-1 text-left text-[13px] hover:bg-secondary ${ring}`}>
                    <span aria-hidden className="w-3.5 shrink-0 text-center text-muted-foreground">✓</span>
                    <span className="min-w-0 truncate">{p.title || pathOf(p.url, from)}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">Saved</span>
                  </button>
                </li>
              ))}
              {g.offered.map((c) => (
                <li key={c.url}>
                  <label className={row}>
                    <input type="checkbox" className={box} checked={ticked.has(c.url)} onChange={() => toggle(c.url)} />
                    <span className="min-w-0 truncate">{c.label}</span>
                    <span className="ml-auto max-w-[55%] truncate text-xs text-muted-foreground" title={c.url}>{pathOf(c.url, from)}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {shown.candidates.length > 0 && (
        <Button variant="outline" size="xs" className="self-start" disabled={!n} onClick={capture}>
          Capture {n} {n === 1 ? "page" : "pages"}
        </Button>
      )}
    </>
  )
}

/** Saved pages as pictures; each offered page is one click, no ticking. */
export function Pictures({ shown, from, open, onAdd, pathOf }: Props) {
  return (
    <>
      {shown.saved.length > 0 && (
        <ul className="grid grid-cols-3 gap-2">
          {shown.saved.map((p) => (
            <li key={p.id} className="min-w-0">
              <button onClick={() => open(p.id)} title={p.url} className={`group block w-full rounded-md text-left ${ring}`}>
                <img src={`${imageBase(p.id)}?w=480`} alt="" className="aspect-[4/3] w-full rounded-md bg-card object-cover object-top shadow-[0_0_0_1px_rgba(255,255,255,0.14)] group-hover:brightness-110" />
                <span className="mt-1.5 block truncate text-xs">{p.title || pathOf(p.url, from)}</span>
                <span className="block truncate text-xs text-muted-foreground">{pathOf(p.url, from)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {shown.candidates.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {shown.candidates.map((c) => (
            <Button key={c.url} variant="outline" size="xs" title={c.url} aria-label={`Capture ${c.label}`} onClick={() => void onAdd([c.url])}>
              <span aria-hidden>+</span> {c.label}
            </Button>
          ))}
        </div>
      )}
    </>
  )
}
