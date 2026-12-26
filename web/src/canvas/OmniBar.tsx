// One bar for search and add, docked at the bottom centre of the canvas. Words search, a link
// offers to capture, a name goes to that capture. By "/", Ctrl+K or any other key, opening and
// closing are instant; by pointer, the list rises out of the field (see omni.css).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react"
import { Command as CommandPrimitive } from "cmdk"
import { History, Layers, ListFilter, Plus, Search, Type, X } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { SetChip, drawSetRow, isSetRow, type BarSets, type Row } from "@/components/sets/bar-rows"
import { Button } from "@/components/ui/button"
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { EXAMPLES, clearSearches, filterLabel, forgetSearch, hasFilter, markCorner, recentSearches, rememberSearch, restoreSearches, setMaterial, type Filter, type FilterOption } from "@/lib/omni"
import { retryModels, type Facets } from "@/lib/api"
import { ModelRing, ModelRow, useModels } from "@/components/ModelStatus"
import { fileRefusal } from "@/lib/links"
import { SWATCHES, exactTerm, type Suggestion } from "@/lib/suggest"
import { omniList, type JumpItem, type ListRow } from "@/lib/omni-list"

export type BarStatus = { searching: boolean; active: boolean; q: string; count: number; slow: boolean }
export type { JumpItem }

type Props = {
  text: string
  filter: Filter
  status: BarStatus
  jump: JumpItem[]
  options: FilterOption[]
  /** The fonts and colours in the library, to suggest. */
  facets: Facets
  /** Chips changed while nothing is being searched: they wait for Enter. */
  onFilter: (filter: Filter) => void
  /** How many captures there are: the bar says so, since it is where a person looks for one. */
  total: number
  /** The bar was opened and closed three times with nothing typed. */
  onStuck?: () => void
  onText: (text: string) => void
  onSearch: (q: string, filter: Filter) => void
  onClear: () => void
  onCapture: (links: string[]) => void
  onJump: (id: string) => void
  onCommand: (key: string) => void
  /** A large import, as part of the panel. */
  queue?: (barOpen: boolean, onJump: (id: string) => void) => ReactNode
  sets: BarSets
}

type Section = { key: string; heading?: ReactNode | undefined; chips?: boolean | undefined; rows: Row[] }

const CHIPS = "**:[[cmdk-group-items]]:flex **:[[cmdk-group-items]]:flex-wrap **:[[cmdk-group-items]]:gap-1.5 **:[[cmdk-group-items]]:px-1 **:[[cmdk-group-items]]:pb-1"
const CHIP = "omni-press w-auto gap-1.5! rounded-full! border px-2.5! py-1! text-xs!"
// the list is above its field and reads from the field upward: the first row sits nearest the typing
const ROWS_UP = "**:[[cmdk-group-items]]:flex **:[[cmdk-group-items]]:flex-col-reverse"
const LIST_UP = "**:[[cmdk-list-sizer]]:flex **:[[cmdk-list-sizer]]:flex-col-reverse"

const pretty = (link: string) => link.replace(/^https?:\/\//i, "").replace(/\/$/, "")

function Remove({ label, tip, onClick, className }: { label: string; tip: string; onClick: () => void; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          tabIndex={-1}
          aria-label={label}
          className={cn("omni-press grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-white/10 hover:text-foreground", className)}
          onClick={(e) => {
            e.stopPropagation()
            onClick()
          }}
        >
          <X className="size-3" />
        </button>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  )
}

type ChipSpec = { key: string; label: string; say: string; face: ReactNode; remove: () => void }

/** What a search has to say when it has no results, or is taking long: a section of the bar's
 *  own panel, rising out of the field like the list does. */
function Notes({ p }: { p: Props }) {
  const { status, filter } = p
  const slow = status.searching && status.slow
  if (!slow && (status.searching || !status.active || status.count)) return null
  const scope = filterLabel(filter)
  const say = slow
    ? "Still searching."
    : !status.q
      ? "No capture has all of these filters."
      : scope
        ? `Nothing matching ${scope} is close to “${status.q}”.`
        : `Nothing on this canvas is close to “${status.q}”.`
  const why = slow
    ? "The first search after startup loads the language model, which can take a few seconds."
    : !scope
      ? "Search understands layout, colour and type words better than brand or topic names."
      : !status.q
        ? "Remove one in the field below, or start over."
        : null
  const actions: [string, () => void][] = slow
    ? []
    : !scope
      ? EXAMPLES.map((ex) => [ex, () => p.onSearch(ex, {})])
      : status.q
        ? [["Remove the filters and search again", () => p.onSearch(status.q, {})]]
        : [["Clear filters", p.onClear]]
  return (
    <div className="omni-note">
      <div>
        <div className="px-2 pt-2 pb-2.5 text-[13px]">
          <p>{say}</p>
          {why && <p className="mt-0.5 text-muted-foreground">{why}</p>}
          {actions.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {actions.map(([label, run]) => (
                <Button key={label} variant="outline" size="xs" className="omni-press rounded-full font-normal" onClick={run}>
                  {label}
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** A search with words takes about 250 ms: showing that it is busy any sooner only flickers. */
const BUSY_AFTER_MS = 400

function useBusy(searching: boolean) {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!searching) return
    const timer = window.setTimeout(() => setLate(true), BUSY_AFTER_MS)
    return () => {
      window.clearTimeout(timer)
      setLate(false)
    }
  }, [searching])
  return searching && late
}

/** How far round the outline each layer of the comet reaches, in hundredths: stacked, they make its
 *  tail. Many short steps, so the fade reads as one and not as bands. */
const COMET = Array.from({ length: 48 }, (_, i) => (i + 1) * 0.5)

/** The searching light. It follows the outline, so it covers the same distance in the same time
 *  on the long sides and round the ends. Each dash ends where the path starts: one head for all. */
function Comet() {
  return (
    <svg className="omni-comet" aria-hidden>
      {COMET.map((length) => (
        <rect key={length} pathLength={100} strokeDasharray={`0 ${100 - length} ${length} 0`} />
      ))}
    </svg>
  )
}

export function OmniBar(p: Props) {
  const { text, filter, status } = p
  const models = useModels()
  const busy = useBusy(status.searching)
  const inputRef = useRef<HTMLInputElement>(null)
  const swapping = useRef(false)
  // opened and left again with nothing done: three times, and a tip is offered
  const acted = useRef(false)
  const idle = useRef(0)
  // the sweep ends at the panel's bottom right corner, and the panel changes height with its list
  const frameRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => markCorner(frameRef.current))
  const [open, setOpen] = useState(false)
  // motion only for what the pointer did: a key press is answered at once
  const byPointer = useRef(false)
  const [motion, setMotion] = useState(false)
  const [closing, setClosing] = useState(false)
  const closer = useRef(0)
  useEffect(() => {
    const pointer = () => (byPointer.current = true)
    const key = () => {
      byPointer.current = false
      setMotion(false)
    }
    window.addEventListener("pointerdown", pointer, true)
    window.addEventListener("keydown", key, true)
    return () => {
      window.removeEventListener("pointerdown", pointer, true)
      window.removeEventListener("keydown", key, true)
      window.clearTimeout(closer.current)
    }
  }, [])
  const [recent, setRecent] = useState(recentSearches)
  const [sel, setSel] = useState("")
  /** The chip the arrows are on. Focus stays in the field, so the list stays open. */
  const [chipAt, setChipAt] = useState<number | null>(null)
  /** How wide the list is once the bar is open: it is laid out at that width from the first frame. */
  const [listWidth, setListWidth] = useState<number>()

  const close = () => {
    acted.current = true
    inputRef.current?.blur()
  }
  const done = () => {
    p.onText(status.q)
    close()
  }
  const search = (q: string, f: Filter = filter) => {
    acted.current = true
    // chips that are words are remembered with the text: typed again, they mean the same
    const said = [...(f.terms ?? []), q].join(" ").trim()
    if (said) setRecent(rememberSearch(said))
    p.onSearch(q, f)
  }

  // a removal can be taken back: a past search cannot always be typed again from memory
  const takeOff = (next: string[], said: string) => {
    const before = recent
    setRecent(next)
    toast(said, { action: { label: "Undo", onClick: () => setRecent(restoreSearches(before)) } })
  }
  const forget = (q: string) => takeOff(forgetSearch(q), "Removed from recent searches")
  const clearRecent = () => takeOff(clearSearches(), "Recent searches cleared")

  // ---------- what the list offers ----------

  const bs = p.sets
  const cur = bs.current
  const asking = bs.asking
  const { sections: listed, first, word, offers } = omniList({ text, filter, active: status.active, searching: status.searching, q: status.q, sets: bs, jump: p.jump, options: p.options, facets: p.facets, recent, material: document.documentElement.dataset.omniGlass })

  const run = (key: string) => () => {
    if (key === "clear-recent") {
      clearRecent()
      p.onText("")
      return
    }
    p.onCommand(key)
    done()
  }
  const thumb = (j: JumpItem) => (j.thumb ? <img src={j.thumb} alt="" className="h-5 w-7 shrink-0 rounded-[3px] object-cover object-top" /> : <span className="h-5 w-7 shrink-0 rounded-[3px] bg-muted" />)
  // a chip added or removed: searched at once when results are showing, otherwise it waits for Enter
  const chips = (next: Filter, q = status.q) => (status.active ? p.onSearch(q, next) : p.onFilter(next))
  const accept = (s: Suggestion) => () => {
    const rest = text.slice(0, text.length - word.length)
    p.onText(rest)
    if (s.kind === "term") chips({ ...filter, terms: [...(filter.terms ?? []), s.value] }, rest.trim())
    else if (s.kind === "like") chips({ ...filter, like: [...(filter.like ?? []), { id: s.id, name: s.value }] }, rest.trim())
    else chips({ ...filter, [s.option.dim]: s.option.key }, rest.trim())
  }
  const face = (s: Suggestion) => {
    if (s.kind === "like") {
      const j = p.jump.find((x) => x.id === s.id)
      return j ? thumb(j) : null
    }
    if (s.kind === "option") return <ListFilter />
    return s.swatch ? <span className="size-3.5 shrink-0 rounded-full border" style={{ background: s.swatch }} /> : <Type />
  }
  const goTo = (id: string) => () => {
    p.onJump(id)
    done()
  }
  const draw = (r: ListRow): Row => {
    const { value } = r
    if (isSetRow(r)) return drawSetRow(r, bs, { clear: () => p.onText(""), done, close, search: (q) => search(q, {}) })
    switch (r.kind) {
      case "capture":
        return {
          value,
          node: (
            <>
              <Plus />
              {r.links.length === 1 ? (
                <span className="truncate">
                  Capture <span className="font-medium">{pretty(r.links[0]!)}</span>
                </span>
              ) : (
                <span className="min-w-0">
                  <span className="block">Capture {r.links.length} links</span>
                  <span className="block truncate text-xs text-muted-foreground">{r.links.map(pretty).join(", ")}</span>
                </span>
              )}
            </>
          ),
          hint: cur ? `Into ${cur.name}` : "Lands in the centre of the view",
          run: () => {
            p.onCapture(r.links)
            p.onText("")
            close()
          },
        }
      case "search":
        return {
          value,
          node: (
            <>
              <Search />
              <span className="truncate">
                Search for “{r.q}”{hasFilter(filter) && <span className="text-muted-foreground"> in {filterLabel(filter)}</span>}
              </span>
            </>
          ),
          run: () => search(r.q),
        }
      case "chips":
        return {
          value,
          node: (
            <>
              <Search />
              <span className="truncate">Search {filterLabel(filter)}</span>
            </>
          ),
          run: () => search(""),
        }
      case "here":
      case "jump":
        return {
          value,
          node: (
            <>
              {thumb(r.item)}
              <span className="truncate">{r.kind === "here" ? <>Go to {r.item.title}</> : r.item.title}</span>
            </>
          ),
          hint: r.kind === "here" ? "Already on this canvas" : r.item.sub,
          run: goTo(r.item.id),
        }
      case "suggest":
        return {
          value,
          node: (
            <>
              {face(r.suggestion)}
              <span className="truncate">{r.suggestion.value}</span>
            </>
          ),
          hint: r.suggestion.hint,
          run: accept(r.suggestion),
        }
      case "command":
        return { value, node: r.command.label, hint: r.command.hint && <Kbd>{r.command.hint}</Kbd>, run: run(r.command.key) }
      case "look":
        return {
          value,
          node: r.material.label,
          run: () => {
            setMaterial(r.material.key)
            done()
          },
        }
      case "appearance":
        return { value, node: "Bar appearance…", run: () => p.onText("appearance") }
      case "past":
        return {
          value,
          node: (
            <>
              {r.recent ? <History /> : <Search />}
              <span className="truncate">{r.q}</span>
            </>
          ),
          // a past search can be taken off the list on its own (the ×, or Delete); the examples cannot
          hint: r.recent ? <Remove label={`Remove “${r.q}” from recent searches`} tip="Remove (Delete)" className="-my-1 -mr-1.5" onClick={() => forget(r.q)} /> : undefined,
          run: () => search(r.q, {}),
        }
      case "filter":
        return {
          value,
          node: (
            <>
              {r.option.label}
              <span className="text-muted-foreground tabular-nums">{r.option.count.toLocaleString("en-US")}</span>
            </>
          ),
          run: () => search(status.q, { ...filter, [r.option.dim]: r.option.key }),
        }
    }
  }
  // what acts on the whole section sits on its heading, as "Retry all" does in an import
  const recentHeading = (
    <span className="flex items-center justify-between">
      Recent
      <Button variant="ghost" size="xs" tabIndex={-1} className="omni-press -my-1 -mr-1.5 text-muted-foreground" onClick={clearRecent}>
        Clear
      </Button>
    </span>
  )
  const sections: Section[] = listed.map((s) => ({ key: s.key, chips: s.chips, heading: s.heading === "Recent" ? recentHeading : s.heading, rows: s.rows.map(draw) }))

  // what the search found, when the list offers to keep it
  const found = status.active && !status.searching && bs.results.length > 0 && (!text.trim() || text.trim() === status.q)

  // Enter takes `first` unless the arrows moved away from it
  useEffect(() => setSel(first), [first, text, open])

  // the list reads from the field upward, so it opens at its end: a long one would open on its far rows
  useLayoutEffect(() => {
    const list = frameRef.current?.querySelector("[cmdk-list]")
    if (open && list) list.scrollTop = list.scrollHeight
  }, [open, text, first])

  // With the list above the field, "up" has to mean "the next row away from the field".
  const swapArrows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (swapping.current || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return
    e.preventDefault()
    swapping.current = true
    e.target.dispatchEvent(new KeyboardEvent("keydown", { key: e.key === "ArrowUp" ? "ArrowDown" : "ArrowUp", bubbles: true, cancelable: true }))
    swapping.current = false
  }

  const count = status.searching ? "Searching…" : status.count ? `${status.count.toLocaleString("en-US")} ${status.count === 1 ? "match" : "matches"}` : "No matches"

  // ---------- the chips, in the order they show ----------

  const chipSpecs: ChipSpec[] = [
    ...(filter.terms ?? []).map((term) => ({
      key: term,
      label: term,
      say: `Remove ${term}`,
      face: (SWATCHES[term] ?? term.startsWith("#")) ? <span className="size-3 rounded-full border" style={{ background: SWATCHES[term] ?? term }} /> : <Type className="size-3" />,
      remove: () => chips({ ...filter, terms: filter.terms!.filter((x) => x !== term) }),
    })),
    ...(filter.like ?? []).map((l) => ({
      key: l.id,
      label: l.name,
      say: `Remove ${l.name}`,
      face: thumb(p.jump.find((j) => j.id === l.id) ?? { id: l.id, title: l.name, sub: "", address: "" }),
      remove: () => chips({ ...filter, like: filter.like!.filter((x) => x.id !== l.id) }),
    })),
    ...(["type", "status"] as const)
      .filter((dim) => filter[dim])
      .map((dim) => {
        const label = filterLabel({ [dim]: filter[dim] })
        return { key: dim, label, say: `Stop showing only ${label}`, face: null, remove: () => chips({ ...filter, [dim]: undefined }) }
      }),
  ]
  const onChip = chipAt === null ? null : Math.min(chipAt, chipSpecs.length - 1)

  /** The keys the field takes for itself. True when the key is dealt with. */
  const fieldKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const atStart = e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0
    if (e.key === "ArrowLeft" && atStart && chipSpecs.length) {
      setChipAt(onChip === null ? chipSpecs.length - 1 : Math.max(0, onChip - 1))
      return true
    }
    if (onChip !== null && onChip >= 0) {
      if (e.key === "ArrowRight") return (setChipAt(onChip + 1 < chipSpecs.length ? onChip + 1 : null), true)
      if (e.key === "Backspace" || e.key === "Delete") {
        chipSpecs[onChip]!.remove()
        setChipAt(chipSpecs.length > 1 ? Math.min(onChip, chipSpecs.length - 2) : null)
        return true
      }
      if (e.key === "Escape") return (setChipAt(null), true)
      setChipAt(null)
    }
    // one Escape per step: the text goes first, then the bar closes
    if (e.key === "Escape" && text) return (p.onText(""), true)
    // Home and End belong to the text, not to the list
    if (e.key === "Home" || e.key === "End") {
      e.stopPropagation()
      return false
    }
    if (e.key === "Delete" && !text && recent.length && sel.startsWith("past-")) {
      const q = recent[Number(sel.slice(5))]
      if (q) return (forget(q), true)
    }
    if (e.key === "Backspace" && !text && chipSpecs.length) return (chipSpecs.at(-1)!.remove(), true)
    if (e.key === "Backspace" && !text && cur && !asking) return (bs.leave(), true)
    return false
  }

  // a list folding away keeps what it held: leaving can change what the bar would offer (a new set
  // is no longer being named), and the new rows made it jump to full height on the way out
  const [held, setHeld] = useState<typeof sections>([])
  const holding = useRef(sections)
  if (open) holding.current = sections

  const list = (open || closing) && (
    <div className="omni-drawer" data-closing={!open}>
      <div>
    <CommandList className={LIST_UP} style={{ maxHeight: 372 }}>
      {/* the list highlights its first row by itself: where Enter must do nothing, that row is one that does nothing */}
      {open && first === "none" && <CommandItem value="none" aria-hidden className="sr-only" onSelect={() => {}} />}
      {(open ? sections : held).map((s) => (
        <CommandGroup key={s.key} heading={s.heading} className={s.chips ? CHIPS : ROWS_UP}>
          {s.rows.map((r) => (
            <CommandItem key={r.value} value={r.value} onSelect={r.run} className={s.chips ? CHIP : undefined}>
              {r.node}
              <span data-slot="command-shortcut" hidden={!r.hint} className="ml-auto pl-3 text-xs whitespace-nowrap text-muted-foreground">
                {r.hint}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      ))}
    </CommandList>
      </div>
    </div>
  )

  const field = (
    <div className="omni-field flex min-h-9 shrink-0 items-start gap-2 rounded-lg bg-input/30 px-2.5" onClick={(e) => !(e.target as HTMLElement).closest("button") && inputRef.current?.focus()}>
      <Search className="mt-2.5 size-4 shrink-0 opacity-50" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 py-1.5">
      <SetChip sets={bs} filtered={hasFilter(filter)} />
      {chipSpecs.map((c, i) => (
        <span key={c.key} data-on={i === onChip} className="omni-chip flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-white/10 pl-2 text-xs ring-1 ring-white/15 ring-inset data-[on=true]:ring-ring">
          {c.face}
          <span className="max-w-28 truncate">{c.label}</span>
          <Remove label={c.say} tip="Remove (Backspace)" className="-ml-1" onClick={c.remove} />
        </span>
      ))}
      <CommandPrimitive.Input
        ref={inputRef}
        data-slot="command-input"
        value={text}
        onValueChange={(v) => {
          setChipAt(null)
          // a space after a colour, #hex or font typed alone makes its chip; in a sentence the words stay words
          const exact = v.endsWith(" ") && !v.trim().includes(" ") ? exactTerm(v.trim(), p.facets) : null
          if (!exact || filter.terms?.includes(exact)) return p.onText(v)
          p.onText("")
          chips({ ...filter, terms: [...(filter.terms ?? []), exact] }, "")
        }}
        placeholder={asking ? "Name it, then Enter" : hasFilter(filter) ? "" : cur ? "Search, or paste a link to add" : p.total ? `Search ${p.total.toLocaleString("en-US")} ${p.total === 1 ? "capture" : "captures"}, or paste a link` : "Search, or paste a link to capture"}
        aria-label="Search or add"
        autoComplete="off"
        spellCheck={false}
        // left with nothing typed, the empty field gives its room to the chips
        className={cn("h-6 bg-transparent text-sm outline-hidden placeholder:text-muted-foreground", !open && !text && chipSpecs.length ? "w-0 min-w-0" : "max-w-full min-w-8 flex-1 [field-sizing:content]")}
        onFocus={() => {
          window.clearTimeout(closer.current)
          // the canvas, not the bar: the bar is still on its way to full width
          const canvas = frameRef.current?.closest("[data-ui]")?.parentElement
          if (canvas) setListWidth(Math.min(cur ? 680 : 560, canvas.clientWidth - 32) - 10)
          setMotion(byPointer.current)
          setClosing(false)
          setOpen(true)
        }}
        onBlur={() => {
          setChipAt(null)
          setHeld(holding.current)
          if (asking) bs.cancelNew()
          setMotion(byPointer.current)
          // the list stays for as long as it takes to fold away
          if (byPointer.current) {
            setClosing(true)
            closer.current = window.setTimeout(() => setClosing(false), 150)
          }
          setOpen(false)
          const gaveUp = !acted.current && !text.trim()
          acted.current = false
          idle.current = gaveUp ? idle.current + 1 : 0
          if (idle.current >= 3) {
            idle.current = 0
            p.onStuck?.()
          }
        }}
        onKeyDown={(e) => {
          if (fieldKey(e)) {
            e.preventDefault()
            // the canvas listens for Escape too, and would close the bar in the same press
            e.stopPropagation()
            return
          }
          if (e.key === "Tab" && !e.shiftKey && offers.length) {
            e.preventDefault()
            accept(offers[sel.startsWith("sug-") ? Number(sel.slice(4)) : 0]!)()
          }
        }}
        onPaste={(e) => {
          // files cannot be added here (images and videos come later); text stays in the field
          if (!e.clipboardData.files.length) return
          e.preventDefault()
          toast(fileRefusal([...e.clipboardData.files].map((f) => f.name), "Paste"))
        }}
      />
      </div>
      {status.active && (status.searching ? busy : status.count > 0 || open) && <span key={count} className="omni-swap flex h-9 shrink-0 items-center text-xs whitespace-nowrap text-muted-foreground tabular-nums">{count}</span>}
      {status.active && (
        <Button variant="ghost" size="icon-xs" className="omni-press mt-1.5" aria-label="Clear search" onClick={p.onClear}>
          <X />
        </Button>
      )}
      {found && !open && (
        <Button variant="secondary" size="xs" className="omni-press mt-1.5" onClick={() => inputRef.current?.focus()}>
          <Layers /> {cur ? "Add all" : "Keep"}
        </Button>
      )}
      {!open && <ModelRing m={models} />}
      {!status.active && !open && <Kbd className="omni-key mt-2">/</Kbd>}
    </div>
  )

  return (
    <div data-ui data-motion={motion} className={cn("absolute bottom-4 left-1/2 z-[11] -translate-x-1/2", cur ? "w-[min(680px,calc(100%-32px))]" : open || status.active || hasFilter(filter) || asking ? "w-[min(560px,calc(100%-32px))]" : "w-[360px]")} style={{ "--omni-list": listWidth ? `${listWidth}px` : "100%" } as CSSProperties}>
      <div ref={frameRef} className="omni-focus" data-busy={busy}>
        <Command label="Search or add" shouldFilter={false} value={sel} onValueChange={setSel} className="h-auto border border-input shadow-[0_8px_24px_rgba(0,0,0,0.4)]" onMouseDown={(e) => (e.target as HTMLElement).tagName !== "INPUT" && e.preventDefault()} onKeyDown={swapArrows}>
          {open && <ModelRow m={models} onRetry={() => void retryModels()} />}
          {p.queue?.(open, p.onJump)}
          {list}
          {!open && <Notes p={p} />}
          {field}
        </Command>
        {busy && <Comet />}
      </div>
    </div>
  )
}
