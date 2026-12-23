// THROWAWAY: three ways to attach things to the bar. Colour and font search and "like this
// saved capture" call the real server. Saving an image, and finding captures like a dropped
// image, have no endpoint yet and are stand-ins that say so.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { AtSign, ImagePlus, LayoutGrid, Plus, Search, Type, X } from "lucide-react"
import { toast } from "sonner"

import { fetchSimilar, searchLibrary, titleOf, type Capture } from "../../src/lib/api"
import { GROUPS } from "../../src/lib/groups"
import { Backdrop, mount, thumb, useLab, type Lib } from "./shared"
import "./picker.css"

const MAX_IMAGES = 10
const MAX_REFS = 4
const COLOURS = { red: "#e5484d", orange: "#f76b15", yellow: "#ffc53d", green: "#30a46c", teal: "#12a594", blue: "#3b82f6", purple: "#8e4ec6", pink: "#d6409f" }

type Img = { kind: "image"; id: string; name: string; url: string; rgb: number[] }
type Ref = { kind: "ref"; id: string; name: string }
type Colour = { kind: "colour"; id: string; name: string }
type Font = { kind: "font"; id: string; name: string }
type PageKind = { kind: "type"; id: string; name: string }
type Att = Img | Ref | Colour | Font | PageKind
type Results = { label: string; captures: Capture[] } | null

// ---------- what the three share ----------

const average = async (url: string) => {
  const img = new Image()
  img.src = url
  await img.decode()
  const c = document.createElement("canvas")
  c.width = c.height = 1
  const x = c.getContext("2d")!
  x.drawImage(img, 0, 0, 1, 1)
  return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)]
}
const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
const fullHex = (h: string) => (h.length === 4 ? "#" + [...h.slice(1)].map((c) => c + c).join("") : h).toLowerCase()
const lab = (hex: string) => {
  const [r, g, b] = rgbOf(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b)
  return [116 * y - 16, 500 * (f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047) - y), 200 * (y - f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883))]
}
const HEX_NEAR = 30
function nearHex(lib: Lib, hex: string) {
  const want = lab(hex)
  return new Map(
    lib.captures.flatMap((c) => {
      const d = Math.min(...(lib.details.get(c.id)?.palette?.colors ?? []).filter((p) => p.share >= 0.004).map((p) => Math.hypot(...lab(p.hex).map((v, k) => v - want[k]!))))
      return d <= HEX_NEAR ? [[c.id, 1 - d / HEX_NEAR] as const] : []
    })
  )
}

function fontsOf(lib: Lib) {
  // "inter" and "Inter" are one font: counted once per capture, shown with a capital where there is one
  const names = new Map<string, string>()
  const count = new Map<string, number>()
  for (const d of lib.details.values()) {
    const used = [d.signals?.headingFont.family, d.signals?.bodyFont.family].filter((f): f is string => !!f)
    for (const f of used) if (!names.has(f.toLowerCase()) || f !== f.toLowerCase()) names.set(f.toLowerCase(), f)
    for (const k of new Set(used.map((f) => f.toLowerCase()))) count.set(k, (count.get(k) ?? 0) + 1)
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([k, n]) => [names.get(k)!, n] as const)
}

function useAttach(lib: Lib) {
  const [atts, setAtts] = useState<Att[]>([])
  const [text, setText] = useState("")
  const [results, setResults] = useState<Results>(null)
  const [saved, setSaved] = useState<{ src: string; label: string }[]>([])
  const [over, setOver] = useState(false)
  const fonts = useMemo(() => fontsOf(lib), [lib])
  const images = atts.filter((a): a is Img => a.kind === "image")

  const add = (a: Att) =>
    setAtts((all) => {
      if (all.some((x) => x.kind === a.kind && x.id === a.id)) return all
      if (a.kind === "ref" && all.filter((x) => x.kind === "ref").length >= MAX_REFS) return (toast(`Up to ${MAX_REFS} saved captures at once`), all)
      return [...all, a]
    })
  const remove = (a: Att) => setAtts((all) => all.filter((x) => x !== a))

  const addFiles = async (files: File[]) => {
    const ok = files.filter((f) => f.type.startsWith("image/"))
    if (ok.length < files.length) toast("Only images can be attached")
    const room = MAX_IMAGES - images.length
    if (ok.length > room) toast(`Up to ${MAX_IMAGES} images at once. ${ok.length - room} not added`)
    for (const f of ok.slice(0, room)) {
      const url = URL.createObjectURL(f)
      add({ kind: "image", id: url, name: f.name || "Pasted image", url, rgb: await average(url) })
    }
  }

  // a file pasted or dropped anywhere lands in the bar
  const addRef = useRef(addFiles)
  useEffect(() => void (addRef.current = addFiles))
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (!e.clipboardData?.files.length) return
      e.preventDefault()
      void addRef.current([...e.clipboardData.files])
    }
    const drag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return
      e.preventDefault()
      setOver(e.type === "dragover")
      if (e.type === "drop") void addRef.current([...e.dataTransfer.files])
    }
    const out = (e: DragEvent) => !e.relatedTarget && setOver(false)
    document.addEventListener("paste", paste)
    document.addEventListener("dragover", drag)
    document.addEventListener("drop", drag)
    document.addEventListener("dragleave", out)
    return () => {
      document.removeEventListener("paste", paste)
      document.removeEventListener("dragover", drag)
      document.removeEventListener("drop", drag)
      document.removeEventListener("dragleave", out)
    }
  }, [])

  const save = () => {
    setSaved((s) => [...images.map((i) => ({ src: i.url, label: `${i.name} (stand-in, not stored)` })), ...s])
    setAtts((a) => a.filter((x) => x.kind !== "image"))
    setResults(null)
    toast(`${images.length === 1 ? "Image" : `${images.length} images`} added. Stand-in: the server cannot store images yet`)
  }

  const search = async () => {
    const hexes = atts.filter((a) => a.kind === "colour" && a.name.startsWith("#")).map((a) => a.name)
    const type = atts.find((a) => a.kind === "type")?.id
    const terms = [...atts.filter((a) => (a.kind === "colour" && !a.name.startsWith("#")) || a.kind === "font").map((a) => a.name), text.trim()].filter(Boolean)
    const refs = atts.filter((a): a is Ref => a.kind === "ref")
    if (!terms.length && !refs.length && !images.length && !hexes.length && !type) return
    try {
      const scores: Map<string, number>[] = []
      for (const h of hexes) scores.push(nearHex(lib, h))
      if (terms.length || type) scores.push(new Map((await searchLibrary(terms.join(" "), { type })).map((h, i, all) => [h.id, 1 - i / all.length])))
      // several references: each one adds its score, so a capture close to all of them comes first
      if (refs.length) {
        const sum = new Map<string, number>()
        for (const r of refs) for (const h of await fetchSimilar(r.id)) sum.set(h.id, (sum.get(h.id) ?? 0) + (h.score ?? 0))
        scores.push(sum)
      }
      // stand-in for image likeness: the closest overall colour
      if (images.length) {
        const near = lib.captures.map((c) => {
          const colors = lib.details.get(c.id)?.palette?.colors ?? []
          const d = Math.min(...images.map((img) => colors.slice(0, 1).reduce((_, p) => Math.hypot(...rgbOf(p.hex).map((v, k) => v - img.rgb[k]!)), 999)))
          return [c.id, 1 - d / 999] as const
        })
        scores.push(new Map(near.sort((a, b) => b[1] - a[1]).slice(0, 12)))
      }
      const captures = lib.captures
        .filter((c) => scores.every((s) => s.has(c.id)))
        .sort((a, b) => scores.reduce((n, s) => n + s.get(b.id)! - s.get(a.id)!, 0))
      const label = [...atts.map((a) => (a.kind === "image" ? "image (by colour, stand-in)" : a.kind === "ref" ? `like ${a.name}` : a.name)), text.trim()].filter(Boolean).join(" + ")
      setResults({ label, captures })
      ;(document.activeElement as HTMLElement | null)?.blur()
    } catch (e) {
      toast(`The search did not work: ${(e as Error).message}`)
    }
  }

  const clear = () => {
    setAtts([])
    setText("")
    setResults(null)
  }
  return { atts, add, remove, addFiles, images, text, setText, results, saved, over, fonts, save, search, clear }
}
type A = ReturnType<typeof useAttach>

const onKeys = (a: A, extra?: () => boolean) => (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === "Backspace" && !a.text && a.atts.length) a.remove(a.atts.at(-1)!)
  if (e.key === "Escape") return a.text || a.atts.length || a.results ? a.clear() : e.currentTarget.blur()
  if (e.key !== "Enter" || extra?.()) return
  // Enter does the safe thing first: pictures with nothing else are saved
  if (a.images.length && a.atts.length === a.images.length && !a.text) a.save()
  else void a.search()
}

const Face = ({ a }: { a: Att }) =>
  a.kind === "image" ? (
    <img src={a.url} alt="" className="size-5 rounded-[3px] object-cover" />
  ) : a.kind === "ref" ? (
    <img src={thumb(a.id, 120)} alt="" className="h-5 w-7 rounded-[3px] object-cover object-top" />
  ) : a.kind === "type" ? (
    <LayoutGrid className="size-3" />
  ) : a.kind === "colour" ? (
    <span className="size-3 rounded-full" style={{ background: COLOURS[a.name as keyof typeof COLOURS] ?? a.name }} />
  ) : (
    <Type className="size-3" />
  )

const Chip = ({ a, onRemove }: { a: Att; onRemove: () => void }) => (
  <span className="flex shrink-0 items-center gap-1.5 rounded-md bg-muted py-0.5 pr-0.5 pl-1 text-xs">
    <Face a={a} />
    <span className="max-w-28 truncate">{a.name}</span>
    <button type="button" aria-label={`Remove ${a.name}`} onClick={onRemove} className="grid size-4 place-items-center rounded-sm text-muted-foreground hover:text-foreground">
      <X className="size-3" />
    </button>
  </span>
)

const FilePick = ({ a, children, className }: { a: A; children: ReactNode; className: string }) => (
  <label className={`cursor-pointer ${className}`}>
    {children}
    <input type="file" accept="image/*" multiple hidden onChange={(e) => (void a.addFiles([...(e.target.files ?? [])]), (e.target.value = ""))} />
  </label>
)

const Row = ({ onClick, children, hint }: { onClick: () => void; children: ReactNode; hint?: string }) => (
  <button type="button" onClick={onClick} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
    {children}
    {hint && <span className="ml-auto pl-3 text-xs text-muted-foreground">{hint}</span>}
  </button>
)

function Panel({ a, children }: { a: A; children: ReactNode }) {
  return (
    <div className="absolute bottom-4 left-1/2 w-[min(560px,calc(100%-32px))] -translate-x-1/2">
      <div className="omni-focus">
        <div data-slot="command" className="rounded-xl border border-input bg-popover p-1 shadow-[0_8px_24px_rgba(0,0,0,0.4)]" style={a.over ? { borderColor: "var(--ring)" } : undefined}>
          {a.over ? <p className="grid h-9 place-items-center text-sm">Drop to attach</p> : children}
        </div>
      </div>
    </div>
  )
}

const Count = ({ a }: { a: A }) =>
  a.results && (
    <>
      <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{a.results.captures.length} matches</span>
      <button type="button" aria-label="Clear search" onClick={a.clear}>
        <X className="size-3.5" />
      </button>
    </>
  )

/** Saved captures whose title or address holds what was typed, for attaching one. */
const matching = (lib: Lib, q: string) => (q ? lib.captures.filter((c) => `${titleOf(c)} ${c.url}`.toLowerCase().includes(q)) : lib.captures).slice(0, 4)
const refOf = (c: Capture): Ref => ({ kind: "ref", id: c.id, name: titleOf(c) })

// ---------- 1. Tray: attachments sit above the field; the list says what Enter will do ----------

function Tray({ lib, a }: { lib: Lib; a: A }) {
  const [open, setOpen] = useState(false)
  const t = a.text.trim().toLowerCase()
  const n = a.images.length
  const take = (x: Att) => (a.add(x), a.setText(""))
  const colour = Object.keys(COLOURS).find((c) => t && c.startsWith(t))
  const font = a.fonts.find(([f]) => t.length > 1 && f.toLowerCase().includes(t))
  return (
    <Panel a={a}>
      <div onMouseDown={(e) => (e.target as HTMLElement).tagName !== "INPUT" && e.preventDefault()}>
        {open && (
          <div className="pb-1">
            {n > 0 && (
              <>
                <Row onClick={a.save} hint="Enter">
                  <Plus className="size-4" /> Save {n === 1 ? "this image" : `${n} images`}
                </Row>
                <Row onClick={() => void a.search()}>
                  <Search className="size-4" /> Find captures like {n === 1 ? "it" : "them"}
                </Row>
              </>
            )}
            {colour && (
              <Row onClick={() => take({ kind: "colour", id: colour, name: colour })} hint="Colour">
                <Face a={{ kind: "colour", id: colour, name: colour }} /> {colour}
              </Row>
            )}
            {font && (
              <Row onClick={() => take({ kind: "font", id: font[0], name: font[0] })} hint={`Font, ${font[1]}`}>
                <Type className="size-4" /> {font[0]}
              </Row>
            )}
            {t &&
              matching(lib, t).map((c) => (
                <Row key={c.id} onClick={() => take(refOf(c))} hint="More like this">
                  <Face a={refOf(c)} /> <span className="truncate">{titleOf(c)}</span>
                </Row>
              ))}
            {!t && !n && <p className="px-2 py-1.5 text-xs text-muted-foreground">Paste or drop images. Type a colour, a font or a saved page to add it.</p>}
          </div>
        )}
        {a.atts.length > 0 && (
          <div className="flex flex-wrap gap-1.5 p-1">
            {a.atts.map((x) =>
              x.kind === "image" ? (
                <span key={x.id} className="relative">
                  <img src={x.url} alt={x.name} title={x.name} className="h-14 w-20 rounded-md border object-cover" />
                  <button type="button" aria-label={`Remove ${x.name}`} onClick={() => a.remove(x)} className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full border bg-background">
                    <X className="size-3" />
                  </button>
                </span>
              ) : (
                <Chip key={x.kind + x.id} a={x} onRemove={() => a.remove(x)} />
              )
            )}
          </div>
        )}
        <div className="omni-field flex h-9 items-center gap-2 rounded-lg bg-input/30 px-2.5">
          <FilePick a={a} className="text-muted-foreground hover:text-foreground">
            <Plus className="size-4" aria-label="Attach images" />
          </FilePick>
          <input value={a.text} onChange={(e) => a.setText(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeys(a)} placeholder="Search, paste a link, or drop images" aria-label="Search or add" className="h-full min-w-0 flex-1 bg-transparent text-sm outline-hidden" />
          <Count a={a} />
        </div>
      </div>
    </Panel>
  )
}

// ---------- 2. Tokens: everything is a chip in the field, with suggestions as you type ----------

type Offer = { att: Att; hint: string }

/** What the word being typed could become. */
function suggest(lib: Lib, a: A, t: string): Offer[] {
  if (!t) return []
  if (t.startsWith("@")) return matching(lib, t.slice(1)).map((c) => ({ att: refOf(c), hint: "Saved" }))
  if (t.startsWith("#")) {
    if (HEX.test(t)) return [{ att: { kind: "colour", id: fullHex(t), name: fullHex(t) }, hint: `${nearHex(lib, fullHex(t)).size} near it` }]
    // part of a hex: the palette colours in the library that start this way
    const seen = new Set([...lib.details.values()].flatMap((d) => d.palette?.colors.map((p) => p.hex.toLowerCase()) ?? []))
    return [...seen].filter((h) => h.startsWith(t)).slice(0, 5).map((h) => ({ att: { kind: "colour", id: h, name: h }, hint: "In your library" }))
  }
  const starts = (name: string) => name.toLowerCase().split(" ").some((w) => w.startsWith(t)) || name.toLowerCase().startsWith(t)
  const types = new Map<string, number>()
  for (const c of lib.captures) types.set(c.pageType ?? "other", (types.get(c.pageType ?? "other") ?? 0) + 1)
  return [
    ...Object.keys(COLOURS).filter(starts).map((c): Offer => ({ att: { kind: "colour", id: c, name: c }, hint: "Colour" })),
    ...GROUPS.filter((g) => types.has(g.key) && (starts(g.label) || starts(g.key))).map((g): Offer => ({ att: { kind: "type", id: g.key, name: g.label }, hint: `Type, ${types.get(g.key)}` })),
    ...a.fonts.filter(([f]) => starts(f)).map(([f, n]): Offer => ({ att: { kind: "font", id: f, name: f }, hint: `Font, ${n}` })),
  ].slice(0, 6)
}

function Tokens({ lib, a }: { lib: Lib; a: A }) {
  const t = a.text.trim().toLowerCase()
  const [pick, setPick] = useState(0)
  const [closed, setClosed] = useState(false)
  const [focused, setFocused] = useState(false)
  const offers = suggest(lib, a, t)
  const exact = (w: string): Att | null => {
    if (HEX.test(w)) return { kind: "colour", id: fullHex(w), name: fullHex(w) }
    return suggest(lib, a, w).find((o) => o.att.kind !== "ref" && o.att.name.toLowerCase() === w)?.att ?? null
  }
  const list = focused && !closed ? offers : []
  const at = Math.min(pick, list.length - 1)
  const take = (x: Att) => {
    // one page type at a time: a second one replaces the first
    if (x.kind === "type") a.atts.filter((y) => y.kind === "type").forEach(a.remove)
    a.add(x)
    a.setText("")
    setPick(0)
  }
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (list.length) {
      // the list is above the field, so "up" goes away from it
      if (e.key === "ArrowUp" || e.key === "ArrowDown") return (e.preventDefault(), setPick((at + (e.key === "ArrowUp" ? 1 : list.length - 1)) % list.length))
      if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) return (e.preventDefault(), take(list[at]!.att))
      if (e.key === "Escape") return (e.preventDefault(), setClosed(true))
    }
    onKeys(a)(e)
  }
  return (
    <Panel a={a}>
      {list.length > 0 && (
        <div role="listbox" aria-label="Suggestions" onMouseDown={(e) => e.preventDefault()} className="flex flex-col-reverse pb-1">
          {list.map((o, i) => (
            <button key={o.att.kind + o.att.id} type="button" role="option" aria-selected={i === at} onMouseMove={() => setPick(i)} onClick={() => take(o.att)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm aria-selected:bg-muted">
              <span className="grid w-7 shrink-0 place-items-center">
                <Face a={o.att} />
              </span>
              <span className="truncate">{o.att.name}</span>
              <span className="ml-auto pl-3 text-xs whitespace-nowrap text-muted-foreground">
                {o.hint}
                {i === at && " ↵"}
              </span>
            </button>
          ))}
        </div>
      )}
      {a.images.length > 0 && (
        <div className="flex gap-1.5 px-1 py-1">
          <button type="button" onClick={a.save} className="rounded-full border px-2.5 py-1 text-xs hover:bg-muted">
            Save {a.images.length === 1 ? "image" : `${a.images.length} images`}
          </button>
          <button type="button" onClick={() => void a.search()} className="rounded-full border px-2.5 py-1 text-xs hover:bg-muted">
            Find similar
          </button>
        </div>
      )}
      <div className="omni-field flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg bg-input/30 px-2.5 py-1">
        <Search className="size-4 opacity-50" />
        {a.atts.map((x) => (
          <Chip key={x.kind + x.id} a={x} onRemove={() => a.remove(x)} />
        ))}
        <input
          value={a.text}
          onChange={(e) => {
            const v = e.target.value
            const w = v.trim().toLowerCase()
            // a space makes the chip, unless a longer name starts the same way ("geist" and "geist mono")
            const x = !v.startsWith("@") && v.endsWith(" ") && !a.fonts.some(([f]) => f.toLowerCase().startsWith(w + " ")) ? exact(w) : null
            setPick(0)
            setClosed(false)
            if (x) take(x)
            else a.setText(v)
          }}
          onKeyDown={keys}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={a.atts.length ? "" : "Colour, #hex, type, font, @saved page…"}
          aria-label="Search or add"
          className="h-7 min-w-24 flex-1 bg-transparent text-sm outline-hidden"
        />
        <FilePick a={a} className="text-muted-foreground hover:text-foreground">
          <ImagePlus className="size-4" aria-label="Attach images" />
        </FilePick>
        <button type="button" aria-label="Reference a saved capture" onClick={(e) => (a.setText("@"), (e.currentTarget.parentElement!.querySelector("input:not([type=file])") as HTMLInputElement).focus())} className="text-muted-foreground hover:text-foreground">
          <AtSign className="size-4" />
        </button>
        <Count a={a} />
      </div>
    </Panel>
  )
}

// ---------- 3. Shelf: the field stays plain; each kind has a button and a shelf you browse ----------

function Shelf({ lib, a }: { lib: Lib; a: A }) {
  const [tab, setTab] = useState<"Colour" | "Font" | "Saved" | "Image" | null>(null)
  const shown = a.results ? null : a.images.length && tab === null ? "Image" : tab
  const toggle = (x: Att) => {
    const has = a.atts.find((y) => y.kind === x.kind && y.id === x.id)
    if (has) a.remove(has)
    else a.add(x)
  }
  const on = (id: string) => a.atts.some((x) => x.id === id)
  return (
    <Panel a={a}>
      {shown === "Colour" && (
        <div className="flex gap-2 p-2">
          {Object.entries(COLOURS).map(([name, hex]) => (
            <button key={name} type="button" title={name} aria-label={name} aria-pressed={on(name)} onClick={() => toggle({ kind: "colour", id: name, name })} className="size-8 rounded-full aria-pressed:ring-2 aria-pressed:ring-foreground" style={{ background: hex }} />
          ))}
        </div>
      )}
      {shown === "Font" && (
        <div className="grid max-h-48 grid-cols-2 overflow-auto p-1">
          {a.fonts.map(([f, n]) => (
            <Row key={f} onClick={() => toggle({ kind: "font", id: f, name: f })} hint={on(f) ? "✓" : String(n)}>
              {f}
            </Row>
          ))}
        </div>
      )}
      {shown === "Saved" && (
        <div className="grid max-h-56 grid-cols-4 gap-2 overflow-auto p-2">
          {lib.captures.map((c) => (
            <button key={c.id} type="button" title={titleOf(c)} aria-pressed={on(c.id)} onClick={() => toggle(refOf(c))} className="rounded-md aria-pressed:ring-2 aria-pressed:ring-ring">
              <img src={thumb(c.id, 240)} alt={titleOf(c)} loading="lazy" className="aspect-[4/3] w-full rounded-md object-cover object-top" />
            </button>
          ))}
        </div>
      )}
      {shown === "Image" && (
        <div className="p-2">
          <div className="flex flex-wrap gap-2">
            {a.images.map((i) => (
              <button key={i.id} type="button" aria-label={`Remove ${i.name}`} title="Remove" onClick={() => a.remove(i)}>
                <img src={i.url} alt="" className="h-20 w-28 rounded-md border object-cover" />
              </button>
            ))}
            <FilePick a={a} className="grid h-20 w-28 place-items-center rounded-md border border-dashed text-center text-xs text-muted-foreground">
              Drop, paste or choose
            </FilePick>
          </div>
          {a.images.length > 0 && (
            <button type="button" onClick={a.save} className="mt-2 rounded-full border px-3 py-1 text-xs hover:bg-muted">
              Save to library
            </button>
          )}
        </div>
      )}
      <div className="flex gap-1 p-1">
        {(["Colour", "Font", "Saved", "Image"] as const).map((k) => {
          const n = a.atts.filter((x) => x.kind === ({ Colour: "colour", Font: "font", Saved: "ref", Image: "image" } as const)[k]).length
          return (
            <button key={k} type="button" aria-expanded={shown === k} onClick={() => (a.results && a.clear(), setTab(tab === k ? null : k))} className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground aria-expanded:bg-muted aria-expanded:text-foreground">
              {k}
              {n > 0 && ` ${n}`}
            </button>
          )
        })}
      </div>
      <div className="omni-field flex h-9 items-center gap-2 rounded-lg bg-input/30 px-2.5">
        <Search className="size-4 opacity-50" />
        <input value={a.text} onChange={(e) => a.setText(e.target.value)} onKeyDown={onKeys(a)} placeholder="Search, or paste a link" aria-label="Search or add" className="h-full min-w-0 flex-1 bg-transparent text-sm outline-hidden" />
        {a.atts.length > 0 && !a.results && (
          <button type="button" onClick={() => (setTab(null), void a.search())} className="text-xs">
            Search ↵
          </button>
        )}
        <Count a={a} />
      </div>
    </Panel>
  )
}

// ---------- picker ----------

const VARIANTS = [
  ["Tray", Tray],
  ["Tokens", Tokens],
  ["Shelf", Shelf],
] as const

function Variant({ lib, index }: { lib: Lib; index: number }) {
  const a = useAttach(lib)
  const Bar = VARIANTS[index]![1]
  return (
    <>
      {a.results && <p className="absolute top-20 right-6 z-10 rounded-md border bg-popover px-3 py-1.5 text-xs">Results: {a.results.label}</p>}
      <Backdrop captures={a.results?.captures ?? lib.captures} extra={a.results ? undefined : a.saved} />
      {a.results && !a.results.captures.length && <p className="absolute inset-x-0 top-1/3 text-center text-sm text-muted-foreground">Nothing matches all of these. Remove one and search again.</p>}
      <Bar lib={lib} a={a} />
    </>
  )
}

function Page() {
  const { lib, error } = useLab(true)
  const [v, setV] = useState(() => Math.min(2, Math.max(0, Number(new URLSearchParams(location.search).get("v") ?? 1) - 1 || 0)))
  const highlight = useRef<HTMLSpanElement>(null)
  const nav = useRef<HTMLElement>(null)
  useEffect(() => {
    const url = new URL(location.href)
    url.searchParams.set("v", String(v + 1))
    history.replaceState(null, "", url)
    const el = nav.current!.querySelectorAll<HTMLElement>(".proto-picker-item")[v]!
    highlight.current!.style.width = `${el.offsetWidth}px`
    highlight.current!.style.transform = `translateX(${el.offsetLeft}px)`
    requestAnimationFrame(() => nav.current?.setAttribute("data-ready", ""))
  }, [v])
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select,[contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return
      const n = Number(e.key)
      if (n >= 1 && n <= VARIANTS.length) setV(n - 1)
      else if (e.key === "ArrowRight") setV((x) => (x + 1) % VARIANTS.length)
      else if (e.key === "ArrowLeft") setV((x) => (x + VARIANTS.length - 1) % VARIANTS.length)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [])
  return (
    <div className="relative h-full overflow-hidden">
      {lib ? <Variant key={v} lib={lib} index={v} /> : <p className="p-6 text-sm text-muted-foreground">{error || "Reading the library…"}</p>}
      <nav ref={nav} className="proto-picker" data-position="top" aria-label="Prototype variants">
        <span ref={highlight} className="proto-picker-highlight" aria-hidden="true" />
        {VARIANTS.map(([name], i) => (
          <button key={name} className="proto-picker-item" {...(i === v ? { "data-active": true, "aria-current": "true" as const } : {})} onClick={() => setV(i)}>
            {name}
          </button>
        ))}
      </nav>
    </div>
  )
}

mount(<Page />)
