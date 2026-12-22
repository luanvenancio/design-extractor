// One bar for search and add, docked at the bottom centre of the canvas. Words search, a link
// offers to capture, a name goes to that capture. Opening is instant: no view transition and
// no opening animation, by "/", Ctrl+K or a click.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { Command as CommandPrimitive } from "cmdk"
import { History, ListFilter, Plus, Search, X } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command"
import { Kbd } from "@/components/ui/kbd"
import { EXAMPLES, MATERIALS, clearSearches, filterLabel, forgetSearch, hasFilter, markCorner, parseLinks, recentSearches, rememberSearch, samePage, setMaterial, type Filter, type FilterOption } from "@/lib/omni"
import { fileRefusal } from "@/lib/links"

export type BarStatus = { searching: boolean; active: boolean; q: string; count: number; slow: boolean }
export type JumpItem = { id: string; title: string; sub: string; address: string; thumb?: string }

type Props = {
  text: string
  filter: Filter
  status: BarStatus
  jump: JumpItem[]
  options: FilterOption[]
  grouped: boolean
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
}

type Row = { value: string; node: ReactNode; hint?: ReactNode; run: () => void }
type Section = { key: string; heading?: string; chips?: boolean; rows: Row[] }

const NOTE = "rounded-md border bg-background px-3 py-2 text-[13px] text-muted-foreground"
const CHIPS = "**:[[cmdk-group-items]]:flex **:[[cmdk-group-items]]:flex-wrap **:[[cmdk-group-items]]:gap-1.5 **:[[cmdk-group-items]]:px-1 **:[[cmdk-group-items]]:pb-1"
const CHIP = "w-auto gap-1.5! rounded-full! border px-2.5! py-1! text-xs!"
// the list is above its field and reads from the field upward: the first row sits nearest the typing
const ROWS_UP = "**:[[cmdk-group-items]]:flex **:[[cmdk-group-items]]:flex-col-reverse"
const LIST_UP = "**:[[cmdk-list-sizer]]:flex **:[[cmdk-list-sizer]]:flex-col-reverse"

const pretty = (link: string) => link.replace(/^https?:\/\//i, "").replace(/\/$/, "")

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
    if (q) setRecent(rememberSearch(q))
    p.onSearch(q, f)
  }

  // ---------- what the list offers ----------

  const commands = [
    { key: "fit", label: "Fit everything", words: "fit everything all", hint: "F" },
    { key: "zoom100", label: "Zoom to 100%", words: "zoom 100 actual", hint: "" },
    { key: "group", label: p.grouped ? "Stop grouping" : "Group by page type", words: p.grouped ? "ungroup stop grouping group" : "group page type", hint: "" },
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
    hint: "Lands in the centre of the view",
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

  const sections: Section[] = []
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
    if (links.length === 1) sections.push({ key: "search", rows: [searchRow] })
  } else if (t) {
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
    const shows = tl.length < 2 ? [] : p.options.filter((o) => filter[o.dim] !== o.key && o.label.toLowerCase().includes(tl))
    const found = p.jump.filter((j) => `${j.title} ${j.address}`.toLowerCase().includes(tl)).slice(0, 5)
    if (commandFirst) sections.push(cmdSection)
    sections.push({ key: "search", rows: [searchRow] })
    if (links.length) sections.push({ key: "add", rows: [captureRow()] })
    if (shows.length)
      sections.push({
        key: "filters",
        heading: "Show only",
        rows: shows.map((o) => ({
          value: `show-${o.dim}-${o.key}`,
          node: (
            <>
              <ListFilter />
              {o.label}
            </>
          ),
          hint: o.count.toLocaleString("en-US"),
          run: pick(o),
        })),
      })
    if (found.length)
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
  } else {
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
      run: () => search(q),
    }))
    // only once there is something to clear
    if (recent.length) pastRows.push({ value: "past-clear", node: <span className="text-muted-foreground">Clear recent searches</span>, run: () => setRecent(clearSearches()) })
    sections.push({ key: "recent", heading: recent.length ? "Recent" : "Try", rows: pastRows })
    const shows = p.options.filter((o) => filter[o.dim] !== o.key)
    if (shows.length)
      sections.push({
        key: "filters",
        heading: "Show only",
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
    sections.push({
      key: "commands",
      heading: "Canvas",
      chips: true,
      rows: [...commands.map((c) => ({ value: `do-${c.key}`, node: c.label, run: run(c.key) })), { value: "look", node: "Bar appearance…", run: () => p.onText("appearance") }],
    })
  }

  // Enter always acts on the row nearest the field unless the arrows moved away from it
  const first = sections[0]?.rows[0]?.value ?? ""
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

  const list = open && (
    <CommandList className={LIST_UP} style={{ maxHeight: 372 }}>
      {sections.map((s) => (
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
  )

  const field = (
    <div className="omni-field flex h-9 shrink-0 items-center gap-2 rounded-lg bg-input/30 px-2.5" onClick={(e) => !(e.target as HTMLElement).closest("button") && inputRef.current?.focus()}>
      <Search className="size-4 shrink-0 opacity-50" />
      {(["type", "status"] as const)
        .filter((dim) => filter[dim])
        .map((dim) => (
          <span key={dim} className="flex shrink-0 items-center gap-0.5 rounded-md bg-muted py-0.5 pr-0.5 pl-2 text-xs">
            {filterLabel({ [dim]: filter[dim] })}
            <button type="button" tabIndex={-1} aria-label={`Stop showing only ${filterLabel({ [dim]: filter[dim] })}`} className="grid size-4 place-items-center rounded-sm text-muted-foreground hover:text-foreground" onClick={() => p.onSearch(status.q, { ...filter, [dim]: undefined })}>
              <X className="size-3" />
            </button>
          </span>
        ))}
      <CommandPrimitive.Input
        ref={inputRef}
        data-slot="command-input"
        value={text}
        onValueChange={p.onText}
        placeholder={p.total ? `Search ${p.total.toLocaleString("en-US")} captures, or paste a link` : "Search, or paste a link to capture"}
        aria-label="Search or add"
        autoComplete="off"
        spellCheck={false}
        className="h-full min-w-0 flex-1 bg-transparent text-sm outline-hidden placeholder:text-muted-foreground"
        onFocus={() => setOpen(true)}
        onBlur={() => {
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
          if (e.key === "Backspace" && !text && hasFilter(filter)) p.onSearch(status.q, filter.status ? { ...filter, status: undefined } : {})
        }}
        onPaste={(e) => {
          // files cannot be added here (images and videos come later); text stays in the field
          if (!e.clipboardData.files.length) return
          e.preventDefault()
          toast(fileRefusal([...e.clipboardData.files].map((f) => f.name), "Paste"))
        }}
      />
      {status.active && <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{count}</span>}
      {status.active && (
        <Button variant="ghost" size="icon-xs" aria-label="Clear search" onClick={p.onClear}>
          <X />
        </Button>
      )}
      {!status.active && !open && <Kbd className="omni-key">/</Kbd>}
    </div>
  )

  return (
    <div data-ui className={cn("absolute bottom-4 left-1/2 -translate-x-1/2", open || status.active ? "w-[min(560px,calc(100%-32px))]" : "w-[360px]")}>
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
