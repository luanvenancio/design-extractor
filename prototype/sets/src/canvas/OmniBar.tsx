// One bar for search and add, docked at the bottom centre of the canvas. Words search, a link
// offers to capture, a name goes to that capture. By "/", Ctrl+K or any other key, opening and
// closing are instant; by pointer, the list rises out of the field (see omni.css).
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Command as CommandPrimitive } from "cmdk"
import { Check, History, Layers, ListFilter, Plus, Search, Type, X } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { EXAMPLES, MATERIALS, clearSearches, filterLabel, forgetSearch, hasFilter, markCorner, parseLinks, recentSearches, rememberSearch, samePage, setMaterial, type Filter, type FilterOption } from "@/lib/omni"
import type { Facets } from "@/lib/api"
import { fileRefusal } from "@/lib/links"
import { SWATCHES, exactTerm, suggest, type Suggestion } from "@/lib/suggest"

/** Sets, as the bar sees them (prototype). */
export type BarSets = {
  list: { id: string; name: string; urls: string[] }[]
  /** The set the bar is inside: a chip in the field, search looks in it, pasted links go into it. */
  current: { id: string; name: string; urls: string[] } | null
  /** Addresses of what the search is showing. */
  results: string[]
  /** A set just made from results: its chip waits for a better name. */
  naming: boolean
  named: () => void
  rename: (id: string, name: string) => void
  enter: (id: string) => void
  leave: () => void
  create: (name: string, urls: string[]) => void
  add: (id: string, urls: string[]) => void
  captureInto: (id: string, links: string[]) => void
  /** "New set" was pressed: the field takes its name. */
  asking: boolean
  /** Saved pages with a reason to be in the current set. */
  suggestions: { id: string; why: string }[]
  /** Kinds of page, counted over what is not in the set yet. */
  options: FilterOption[]
  cancelNew: () => void
  submitNew: (name: string) => void
  toggle: (id: string, url: string) => void
}

export type BarStatus = { searching: boolean; active: boolean; q: string; count: number; slow: boolean }
export type JumpItem = { id: string; title: string; sub: string; address: string; thumb?: string }

type Props = {
  text: string
  filter: Filter
  status: BarStatus
  jump: JumpItem[]
  options: FilterOption[]
  grouped: boolean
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
  sets?: BarSets
}

type Row = { value: string; node: ReactNode; hint?: ReactNode; run: () => void }
type Section = { key: string; heading?: string; chips?: boolean; rows: Row[] }

const NOTE = "omni-note rounded-md border bg-background px-3 py-2 text-[13px] text-muted-foreground"
const CHIPS = "**:[[cmdk-group-items]]:flex **:[[cmdk-group-items]]:flex-wrap **:[[cmdk-group-items]]:gap-1.5 **:[[cmdk-group-items]]:px-1 **:[[cmdk-group-items]]:pb-1"
const CHIP = "w-auto gap-1.5! rounded-full! border px-2.5! py-1! text-xs!"
// the list is above its field and reads from the field upward: the first row sits nearest the typing
const ROWS_UP = "**:[[cmdk-group-items]]:flex **:[[cmdk-group-items]]:flex-col-reverse"
const LIST_UP = "**:[[cmdk-list-sizer]]:flex **:[[cmdk-list-sizer]]:flex-col-reverse"

const pretty = (link: string) => link.replace(/^https?:\/\//i, "").replace(/\/$/, "")

function Chip({ label, onRemove, children }: { label: string; onRemove: () => void; children: ReactNode }) {
  return (
    <span className="omni-chip flex shrink-0 items-center gap-1.5 rounded-md bg-muted py-0.5 pr-0.5 pl-1.5 text-xs">
      {children}
      <span className="max-w-28 truncate">{label}</span>
      <button type="button" tabIndex={-1} aria-label={`Remove ${label}`} className="grid size-4 place-items-center rounded-sm text-muted-foreground hover:text-foreground" onClick={onRemove}>
        <X className="size-3" />
      </button>
    </span>
  )
}

function Notes({ p, className }: { p: Props; className?: string }) {
  const { status, filter } = p
  if (status.searching && status.slow) return <p className={cn(NOTE, className)}>Still searching. The first search after startup loads the language model, which can take a few seconds.</p>
  if (status.searching || !status.active || status.count) return null
  const scope = filterLabel(filter)
  return (
    <div className={cn(NOTE, "py-2.5", className)}>
      <p>{!status.q ? `Nothing on this canvas matches ${scope}.` : scope ? `Nothing in ${scope} is close to “${status.q}”.` : `Nothing on this canvas is close to “${status.q}”. Search understands layout, colour and type words better than brand or topic names.`}</p>
      {(!scope || status.q) && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {scope ? (
            <Button variant="outline" size="xs" className="rounded-full font-normal" onClick={() => p.onSearch(status.q, {})}>
              Search the whole canvas
            </Button>
          ) : (
            EXAMPLES.map((ex) => (
              <Button key={ex} variant="outline" size="xs" className="rounded-full font-normal" onClick={() => p.onSearch(ex, {})}>
                {ex}
              </Button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

export function OmniBar(p: Props) {
  const { text, filter, status } = p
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

  const t = text.trim()
  const tl = t.toLowerCase()
  const { links, only } = parseLinks(t)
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

  // ---------- what the list offers ----------

  const commands = [
    { key: "fit", label: "Fit everything", words: "fit everything all", hint: "F" },
    { key: "zoom100", label: "Zoom to 100%", words: "zoom 100 actual", hint: "" },
    // with sets, page types live in the Sets menu
    ...(p.sets ? [] : [{ key: "group", label: p.grouped ? "Stop grouping" : "Group by page type", words: p.grouped ? "ungroup stop grouping group" : "group page type", hint: "" }]),
    ...(status.active ? [{ key: "clear", label: "Clear search", words: "clear reset", hint: "Esc" }] : []),
  ]
  const run = (key: string) => () => {
    p.onCommand(key)
    done()
  }
  const pick = (o: FilterOption) => () => search(status.q, { ...filter, [o.dim]: o.key })
  const captureRow = (): Row => ({
    value: "capture",
    node: (
      <>
        <Plus />
        {links.length === 1 ? (
          <span className="truncate">
            Capture <span className="font-medium">{pretty(links[0]!)}</span>
          </span>
        ) : (
          <span className="min-w-0">
            <span className="block">Capture {links.length} links</span>
            <span className="block truncate text-xs text-muted-foreground">{links.map(pretty).join(", ")}</span>
          </span>
        )}
      </>
    ),
    hint: p.sets?.current ? `Into ${p.sets.current.name}` : "Lands in the centre of the view",
    run: () => {
      p.onCapture(links)
      p.onText("")
      close()
    },
  })
  const searchRow: Row = {
    value: "search",
    node: (
      <>
        <Search />
        <span className="truncate">
          Search for “{t}”{hasFilter(filter) && <span className="text-muted-foreground"> in {filterLabel(filter)}</span>}
        </span>
      </>
    ),
    run: () => search(t),
  }
  const thumb = (j: JumpItem) => (j.thumb ? <img src={j.thumb} alt="" className="h-5 w-7 shrink-0 rounded-[3px] object-cover object-top" /> : <span className="h-5 w-7 shrink-0 rounded-[3px] bg-muted" />)
  const word = only ? "" : (/\S*$/.exec(text)?.[0] ?? "")
  const offers = suggest(word, filter, p.facets, p.options, p.jump)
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
  const offerSection: Section = {
    key: "suggest",
    rows: offers.map((s, i) => ({
      value: `sug-${i}`,
      node: (
        <>
          {face(s)}
          <span className="truncate">{s.value}</span>
        </>
      ),
      hint: s.hint,
      run: accept(s),
    })),
  }


  const bs = p.sets
  const cur = bs?.current ?? null
  const others = (bs?.list ?? []).filter((x) => x.id !== cur?.id)
  const setRow = (value: string, label: ReactNode, hint: ReactNode, act: () => void): Row => ({ value, node: <><Layers />{label}</>, hint, run: act })
  const named = (name: string) => <span className="font-medium">{name}</span>
  // what a search found can be kept: as a new set, or into one there is
  // inside a set, typing lists saved pages to add, and the field stays so several can be added
  const addable = bs && cur && !only && tl.length > 1 ? p.jump.filter((j) => `${j.title} ${j.address}`.toLowerCase().includes(tl)).slice(0, 5) : []
  const addSection: Section = {
    key: "addto",
    heading: cur ? `Add to ${cur.name}` : undefined,
    rows: addable.map((j) => addRow(j)),
  }
  function addRow(j: JumpItem, why?: string): Row {
      const has = cur!.urls.includes(j.address)
      return {
        value: `addto-${j.id}`,
        node: (
          <>
            {j.thumb && <img src={j.thumb} alt="" className="h-7 w-10 shrink-0 rounded-[3px] object-cover object-top" />}
            <span className="min-w-0">
              <span className="block truncate">{j.title}</span>
              {why && <span className="block truncate text-xs text-muted-foreground">{why}</span>}
            </span>
          </>
        ),
        hint: has ? <span className="flex items-center gap-1 text-foreground"><Check className="size-3.5" /> Added</span> : <span className="flex items-center gap-1"><Plus className="size-3.5" /> Add</span>,
        run: () => bs!.toggle(cur!.id, j.address),
      }
  }
  const suggestSection: Section = {
    key: "suggested",
    heading: cur ? `Suggested for ${cur.name}` : undefined,
    rows: cur && bs ? bs.suggestions.flatMap((x) => p.jump.filter((j) => j.id === x.id).map((j) => addRow(j, x.why))) : [],
  }
  const found$ = bs && status.active && !status.searching && bs.results.length > 0 && (!t || t === status.q) ? bs.results : null
  const keepName = status.q ? status.q[0]!.toUpperCase() + status.q.slice(1) : filterLabel(filter) || "New set"
  const keepSection: Section = {
    key: "keep",
    heading: found$ ? `Keep ${found$.length === 1 ? "this result" : `these ${found$.length} results`}` : undefined,
    rows: found$
      ? [
          ...(cur ? [setRow("keep-cur", <span className="truncate">Add all to {named(cur.name)}</span>, cur.urls.length, () => { bs!.add(cur.id, found$); done() })] : []),
          setRow("keep-new", <span className="truncate">Save as a new set, {named(keepName)}</span>, "You can rename it", () => { bs!.create(keepName, found$); p.onText(""); close() }),
          ...others.slice(0, 3).map((x) => setRow(`keep-${x.id}`, <span className="truncate">Add to {named(x.name)}</span>, x.urls.length, () => { bs!.add(x.id, found$); done() })),
        ]
      : [],
  }
  // a set found by its name is entered; any other word can become one
  const setHits = t && bs ? others.filter((x) => tl.length > 1 && x.name.toLowerCase().includes(tl)).slice(0, 3) : []
  const goSection: Section = { key: "sets", heading: "Sets", rows: setHits.map((x) => setRow(`set-${x.id}`, <span className="truncate">{x.name}</span>, `${x.urls.length} pages`, () => { p.onText(""); bs!.enter(x.id); close() })) }
  const newSection: Section = { key: "newset", rows: bs && !cur && t && !found$ && !bs.list.some((x) => x.name.toLowerCase() === tl) ? [setRow("set-new", <span className="truncate">New set {named(t)}</span>, undefined, () => { bs.create(t, []); p.onText(""); close() })] : [] }

  const asking = !!bs?.asking
  const sections: Section[] = []
  const nameSection: Section = {
    key: "name",
    rows: [
      t
        ? setRow("name-ok", <span className="truncate">Create {named(t)}</span>, <Kbd>↵</Kbd>, () => { bs!.submitNew(t); p.onText("") })
        : { value: "name-hint", node: <span className="text-muted-foreground">Type a name for the set</span>, run: () => {} },
    ],
  }
  if (found$ && !only) sections.push(keepSection)
  if (addSection.rows.length && !found$) sections.push(addSection)
  if (only) {
    const here = links.length === 1 ? p.jump.find((j) => j.address && samePage(j.address, links[0]!)) : undefined
    if (here)
      sections.push({
        key: "here",
        rows: [
          {
            value: "here",
            node: (
              <>
                {thumb(here)}
                <span className="truncate">Go to {here.title}</span>
              </>
            ),
            hint: "Already on this canvas",
            run: () => {
              p.onJump(here.id)
              done()
            },
          },
        ],
      })
    sections.push({ key: "add", rows: [captureRow()] })
    // the same link, straight into a set
    if (bs && others.length)
      sections.push({
        key: "into",
        heading: here ? "Add it to" : "Capture into",
        rows: others.slice(0, 3).map((x) =>
          setRow(`into-${x.id}`, <span className="truncate">{x.name}</span>, x.urls.length, () => {
            if (here) bs.add(x.id, [here.address])
            else bs.captureInto(x.id, links)
            p.onText("")
            close()
          })
        ),
      })
    if (links.length === 1) sections.push({ key: "search", rows: [searchRow] })
  } else if (word.startsWith("@")) {
    sections.push(offerSection)
  } else if (t && !(found$)) {
    const starts = (words: string) => words.split(" ").some((w) => w.startsWith(tl))
    const cmds = tl.length < 2 ? [] : commands.filter((c) => c.label.toLowerCase().includes(tl) || starts(c.words))
    const cmdSection: Section = { key: "commands", heading: "Canvas", rows: cmds.map((c) => ({ value: `do-${c.key}`, node: c.label, hint: c.hint && <Kbd>{c.hint}</Kbd>, run: run(c.key) })) }
    // how the bar looks is the user's choice: typing "appearance", "frost", "glass" or "solid" offers it
    const material = document.documentElement.dataset.omniGlass
    const looks = tl.length < 2 ? [] : MATERIALS.filter((m) => m.key !== material && ["appearance", "material", "bar", m.key].some((w) => w.startsWith(tl)))
    const lookSection: Section = {
      key: "looks",
      heading: "Bar appearance",
      rows: looks.map((m) => ({
        value: `look-${m.key}`,
        node: m.label,
        run: () => {
          setMaterial(m.key)
          done()
        },
      })),
    }
    // "fit" or "group" typed on its own means the command, not a search for the word
    const commandFirst = !/\s/.test(t) && cmds.some((c) => starts(c.words))
    const found = p.jump.filter((j) => `${j.title} ${j.address}`.toLowerCase().includes(tl)).slice(0, 5)
    // "notion" is a saved site before it is the font NotionInter
    const fontOnly = offers[0]?.kind === "term" && !offers[0].swatch && found.length > 0
    const offersFirst = offers.length > 0 && word === t && !fontOnly
    if (commandFirst) sections.push(cmdSection)
    // a word typed alone is a suggestion first; inside a sentence, Enter searches and Tab takes the suggestion
    else if (offersFirst) sections.push(offerSection)
    if (goSection.rows.length) sections.push(goSection)
    sections.push({ key: "search", rows: [searchRow] })
    if (newSection.rows.length) sections.push(newSection)
    if (offers.length && !(offersFirst && !commandFirst)) sections.push(offerSection)
    if (links.length) sections.push({ key: "add", rows: [captureRow()] })
    if (found.length && !addable.length)
      sections.push({
        key: "jump",
        heading: "Go to",
        rows: found.map((j, i) => ({
          value: `go-${i}`,
          node: (
            <>
              {thumb(j)}
              <span className="truncate">{j.title}</span>
            </>
          ),
          hint: j.sub,
          run: () => {
            p.onJump(j.id)
            done()
          },
        })),
      })
    if (!commandFirst && cmds.length) sections.push(cmdSection)
    if (looks.length) sections.push(lookSection)
  } else if (!found$) {
    if (suggestSection.rows.length) sections.push(suggestSection)
    if (hasFilter(filter) && !status.active)
      sections.push({
        key: "chips",
        rows: [
          {
            value: "chips",
            node: (
              <>
                <Search />
                <span className="truncate">Search {filterLabel(filter)}</span>
              </>
            ),
            run: () => search(""),
          },
        ],
      })
    const past = (recent.length ? recent : EXAMPLES).slice(0, 3)
    const pastRows: Row[] = past.map((q, i) => ({
      value: `past-${i}`,
      node: (
        <>
          {recent.length ? <History /> : <Search />}
          <span className="truncate">{q}</span>
        </>
      ),
      // a past search can be taken off the list on its own; the examples cannot
      hint: recent.length ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Remove “${q}” from recent searches`}
          title="Remove from recent searches"
          className="-mr-1 grid size-5 place-items-center rounded-sm text-muted-foreground hover:bg-background hover:text-foreground"
          onClick={(e) => {
            e.stopPropagation()
            setRecent(forgetSearch(q))
          }}
        >
          <X className="size-3" />
        </button>
      ) : undefined,
      run: () => search(q, {}),
    }))
    // only once there is something to clear
    if (recent.length) pastRows.push({ value: "past-clear", node: <span className="text-muted-foreground">Clear recent searches</span>, run: () => setRecent(clearSearches()) })
    if (!cur) sections.push({ key: "recent", heading: recent.length ? "Recent" : "Try", rows: pastRows })
    if (others.length && !cur) sections.push({ key: "sets", heading: "Sets", chips: true, rows: others.map((x) => ({ value: `set-${x.id}`, node: <><Layers />{x.name}<span className="text-muted-foreground tabular-nums">{x.urls.length}</span></>, run: () => { bs!.enter(x.id); close() } })) })
    // while a set is being filled, the kinds are counted over what could still be added
    const shows = (cur ? bs!.options : p.options).filter((o) => filter[o.dim] !== o.key)
    if (shows.length)
      sections.push({
        key: "filters",
        heading: cur ? "Find more to add" : "Show only",
        chips: true,
        rows: shows.map((o) => ({
          value: `show-${o.dim}-${o.key}`,
          node: (
            <>
              {o.label}
              <span className="text-muted-foreground tabular-nums">{o.count.toLocaleString("en-US")}</span>
            </>
          ),
          run: pick(o),
        })),
      })
    if (cur) sections.push({ key: "try", heading: "Try", chips: true, rows: (recent.length ? recent : EXAMPLES).slice(0, 3).map((q, i) => ({ value: `try-${i}`, node: <><Search />{q}</>, run: () => search(q, {}) })) })
    if (!cur) sections.push({
      key: "commands",
      heading: "Canvas",
      chips: true,
      rows: [...commands.map((c) => ({ value: `do-${c.key}`, node: c.label, run: run(c.key) })), { value: "look", node: "Bar appearance…", run: () => p.onText("appearance") }],
    })
  }

  if (asking) sections.splice(0, sections.length, nameSection)

  // Enter always acts on the row nearest the field unless the arrows moved away from it
  const first = !t && cur ? "none" : (sections[0]?.rows[0]?.value ?? "")
  useEffect(() => setSel(first), [first, text, open])

  // With the list above the field, "up" has to mean "the next row away from the field".
  const swapArrows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (swapping.current || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return
    e.preventDefault()
    swapping.current = true
    e.target.dispatchEvent(new KeyboardEvent("keydown", { key: e.key === "ArrowUp" ? "ArrowDown" : "ArrowUp", bubbles: true, cancelable: true }))
    swapping.current = false
  }

  const count = status.searching ? "Searching…" : status.count ? `${status.count.toLocaleString("en-US")} ${status.count === 1 ? "match" : "matches"}` : "No matches"

  // a list folding away keeps what it held: leaving can change what the bar would offer (a new set
  // is no longer being named), and the new rows made it jump to full height on the way out
  const held = useRef(sections)
  if (open) held.current = sections

  const list = (open || closing) && (
    <div className="omni-drawer" data-closing={!open}>
      <div>
    <CommandList className={LIST_UP} style={{ maxHeight: 372 }}>
      {held.current.map((s) => (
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
    <div className="omni-field flex min-h-9 shrink-0 flex-wrap items-center gap-2 rounded-lg bg-input/30 px-2.5" onClick={(e) => !(e.target as HTMLElement).closest("button") && inputRef.current?.focus()}>
      <Search className="size-4 shrink-0 opacity-50" />
      {asking && (
        <span className="omni-chip omni-set flex shrink-0 items-center gap-1.5 rounded-md bg-muted py-0.5 pr-0.5 pl-1.5 text-xs">
          <Layers className="size-3 opacity-50" />
          New set
          <button type="button" tabIndex={-1} aria-label="Cancel new set" className="grid size-4 place-items-center rounded-sm text-muted-foreground hover:text-foreground" onClick={bs!.cancelNew}>
            <X className="size-3" />
          </button>
        </span>
      )}
      {bs && cur && (
        <span key={cur.id} className="omni-chip omni-set flex shrink-0 items-center gap-1.5 rounded-md bg-muted py-0.5 pr-0.5 pl-1.5 text-xs">
          <Layers className="size-3 opacity-50" />
          {!bs.naming && !hasFilter(filter) && <span className="text-muted-foreground">Adding to</span>}
          {bs.naming ? (
            <input
              autoFocus
              defaultValue={cur.name}
              aria-label="Name of the new set"
              size={Math.max(cur.name.length, 8)}
              className="max-w-48 rounded-sm bg-background px-1 outline-1 outline-ring"
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                if (e.currentTarget.value.trim()) bs.rename(cur.id, e.currentTarget.value.trim())
                bs.named()
              }}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur()
              }}
            />
          ) : (
            <span className={cn("truncate font-medium", hasFilter(filter) ? "max-w-24" : "max-w-36")}>{cur.name}</span>
          )}
          <span key={cur.urls.length} className="omni-count text-muted-foreground tabular-nums">{cur.urls.length}</span>
          <button type="button" tabIndex={-1} aria-label={`Leave ${cur.name}`} className="grid size-4 place-items-center rounded-sm text-muted-foreground hover:text-foreground" onClick={bs.leave}>
            <X className="size-3" />
          </button>
        </span>
      )}
      {(filter.terms ?? []).map((term) => (
        <Chip key={term} label={term} onRemove={() => chips({ ...filter, terms: filter.terms!.filter((x) => x !== term) })}>
          {(SWATCHES[term] ?? term.startsWith("#")) ? <span className="size-3 rounded-full border" style={{ background: SWATCHES[term] ?? term }} /> : <Type className="size-3" />}
        </Chip>
      ))}
      {(filter.like ?? []).map((l) => (
        <Chip key={l.id} label={l.name} onRemove={() => chips({ ...filter, like: filter.like!.filter((x) => x.id !== l.id) })}>
          {thumb(p.jump.find((j) => j.id === l.id) ?? { id: l.id, title: l.name, sub: "", address: "" })}
        </Chip>
      ))}
      {(["type", "status"] as const)
        .filter((dim) => filter[dim])
        .map((dim) => (
          <span key={dim} className="omni-chip flex shrink-0 items-center gap-0.5 rounded-md bg-muted py-0.5 pr-0.5 pl-2 text-xs">
            {filterLabel({ [dim]: filter[dim] })}
            <button type="button" tabIndex={-1} aria-label={`Stop showing only ${filterLabel({ [dim]: filter[dim] })}`} className="grid size-4 place-items-center rounded-sm text-muted-foreground hover:text-foreground" onClick={() => chips({ ...filter, [dim]: undefined })}>
              <X className="size-3" />
            </button>
          </span>
        ))}
      <CommandPrimitive.Input
        ref={inputRef}
        data-slot="command-input"
        value={text}
        onValueChange={(v) => {
          // a space after a colour, #hex or font typed alone makes its chip; in a sentence the words stay words
          const exact = v.endsWith(" ") && !v.trim().includes(" ") ? exactTerm(v.trim(), p.facets) : null
          if (!exact || filter.terms?.includes(exact)) return p.onText(v)
          p.onText("")
          chips({ ...filter, terms: [...(filter.terms ?? []), exact] }, "")
        }}
        placeholder={asking ? "Name it, then Enter" : cur ? (hasFilter(filter) ? "" : "Search, or paste a link to add") : hasFilter(filter) ? "" : p.total ? `Search ${p.total.toLocaleString("en-US")} captures, or paste a link` : "Search, or paste a link to capture"}
        aria-label="Search or add"
        autoComplete="off"
        spellCheck={false}
        className="h-9 min-w-24 flex-1 bg-transparent text-sm outline-hidden placeholder:text-muted-foreground"
        onFocus={() => {
          window.clearTimeout(closer.current)
          setMotion(byPointer.current)
          setClosing(false)
          setOpen(true)
        }}
        onBlur={() => {
          if (bs?.asking) bs.cancelNew()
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
          if (e.key === "Tab" && !e.shiftKey && offers.length) {
            e.preventDefault()
            offerSection.rows[sel.startsWith("sug-") ? Number(sel.slice(4)) : 0]?.run()
          }
          if (e.key === "Backspace" && !text && !hasFilter(filter) && cur) bs!.leave()
          if (e.key !== "Backspace" || text || !hasFilter(filter)) return
          // the last chip first
          if (filter.status) chips({ ...filter, status: undefined })
          else if (filter.type) chips({ ...filter, type: undefined })
          else if (filter.like?.length) chips({ ...filter, like: filter.like.slice(0, -1) })
          else chips({ ...filter, terms: filter.terms!.slice(0, -1) })
        }}
        onPaste={(e) => {
          // files cannot be added here (images and videos come later); text stays in the field
          if (!e.clipboardData.files.length) return
          e.preventDefault()
          toast(fileRefusal([...e.clipboardData.files].map((f) => f.name), "Paste"))
        }}
      />
      {status.active && <span key={count} className="omni-swap text-xs whitespace-nowrap text-muted-foreground tabular-nums">{count}</span>}
      {found$ && !open && (
        <Button variant="secondary" size="xs" onClick={() => inputRef.current?.focus()}>
          <Layers /> {cur ? "Add all" : "Keep"}
        </Button>
      )}
      {status.active && (
        <Button variant="ghost" size="icon-xs" aria-label="Clear search" onClick={p.onClear}>
          <X />
        </Button>
      )}
      {!status.active && !open && <Kbd className="omni-key">/</Kbd>}
    </div>
  )

  return (
    <div data-ui data-motion={motion} className={cn("absolute bottom-4 left-1/2 -translate-x-1/2", cur ? "w-[min(680px,calc(100%-32px))]" : open || status.active ? "w-[min(560px,calc(100%-32px))]" : "w-[360px]")}>
      <Notes p={p} className="mb-2" />
      <div ref={frameRef} className="omni-focus" data-busy={status.searching}>
        <Command label="Search or add" shouldFilter={false} value={sel} onValueChange={setSel} className="h-auto border border-input shadow-[0_8px_24px_rgba(0,0,0,0.4)]" onMouseDown={(e) => (e.target as HTMLElement).tagName !== "INPUT" && e.preventDefault()} onKeyDown={swapArrows}>
          {p.queue?.(open, p.onJump)}
          {list}
          {field}
        </Command>
      </div>
    </div>
  )
}
