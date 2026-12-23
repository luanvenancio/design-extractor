// What sets add to the search and add bar: its rows, and the chip in its field.
import type { ReactNode } from "react"
import { Check, Layers, Plus, X } from "lucide-react"
import { cn } from "cn"

import { Kbd } from "@/components/ui/kbd"
import type { FilterOption } from "@/lib/omni"

export type BarSets = {
  list: { id: string; name: string; urls: string[] }[]
  /** The set being added to: a chip in the field, typed pages are added to it, pasted links go into it. */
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
  toggle: (id: string, url: string) => void
  captureInto: (id: string, links: string[]) => void
  /** "New set" was pressed: the field takes its name. */
  asking: boolean
  cancelNew: () => void
  submitNew: (name: string) => void
  /** Saved pages with a reason to be in the current set. */
  suggestions: { id: string; why: string }[]
  /** Kinds of page, counted over what is not in the set yet. */
  options: FilterOption[]
}

export type Row = { value: string; node: ReactNode; hint?: ReactNode; run: () => void }
export type Section = { key: string; heading?: ReactNode; chips?: boolean; rows: Row[] }

type Jump = { id: string; title: string; address: string; thumb?: string }

const setRow = (value: string, label: ReactNode, hint: ReactNode, run: () => void): Row => ({
  value,
  node: (
    <>
      <Layers />
      {label}
    </>
  ),
  hint,
  run,
})
const named = (name: string) => <span className="font-medium">{name}</span>

/** A saved page, with whether the current set has it. */
export function addRow(sets: BarSets, j: Jump, why?: string): Row {
  const cur = sets.current!
  const has = cur.urls.includes(j.address)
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
    hint: has ? (
      <span className="flex items-center gap-1 text-foreground">
        <Check className="size-3.5" /> Added
      </span>
    ) : (
      <span className="flex items-center gap-1">
        <Plus className="size-3.5" /> Add
      </span>
    ),
    run: () => sets.toggle(cur.id, j.address),
  }
}

/** What a search found can be kept: added to the set being filled, saved as a new one, or added to another. */
export function keepSection(sets: BarSets, found: string[], name: string, kept: () => void, created: () => void): Section {
  const cur = sets.current
  const others = sets.list.filter((s) => s.id !== cur?.id)
  return {
    key: "keep",
    heading: `Keep ${found.length === 1 ? "this result" : `these ${found.length} results`}`,
    rows: [
      ...(cur ? [setRow("keep-cur", <span className="truncate">Add all to {named(cur.name)}</span>, cur.urls.length, () => { sets.add(cur.id, found); kept() })] : []),
      setRow("keep-new", <span className="truncate">Save as a new set, {named(name)}</span>, "You can rename it", () => { sets.create(name, found); created() }),
      ...others.slice(0, 3).map((x) => setRow(`keep-${x.id}`, <span className="truncate">Add to {named(x.name)}</span>, x.urls.length, () => { sets.add(x.id, found); kept() })),
    ],
  }
}

/** A link typed or pasted, straight into a set that is not the one being filled. */
export function intoSection(sets: BarSets, links: string[], saved: Jump | undefined, done: () => void): Section {
  const others = sets.list.filter((s) => s.id !== sets.current?.id)
  return {
    key: "into",
    heading: saved ? "Add it to" : "Capture into",
    rows: others.slice(0, 3).map((x) =>
      setRow(`into-${x.id}`, <span className="truncate">{x.name}</span>, x.urls.length, () => {
        if (saved) sets.add(x.id, [saved.address])
        else sets.captureInto(x.id, links)
        done()
      }),
    ),
  }
}

/** Typed words that name a set go to it. */
export function goSetsSection(sets: BarSets, typed: string, enter: (id: string) => void): Section {
  const words = typed.toLowerCase()
  const hits = words.length > 1 ? sets.list.filter((x) => x.id !== sets.current?.id && x.name.toLowerCase().includes(words)).slice(0, 3) : []
  return { key: "sets", heading: "Sets", rows: hits.map((x) => setRow(`set-${x.id}`, <span className="truncate">{x.name}</span>, `${x.urls.length} pages`, () => enter(x.id))) }
}

/** Any other words can become a set, while none is being filled. */
export function newSetSection(sets: BarSets, typed: string, made: () => void): Section {
  const free = !sets.current && !sets.list.some((x) => x.name.toLowerCase() === typed.toLowerCase())
  return { key: "newset", rows: free ? [setRow("set-new", <span className="truncate">New set {named(typed)}</span>, undefined, () => { sets.create(typed, []); made() })] : [] }
}

/** The sets to open, on the empty field. */
export function setChips(sets: BarSets, enter: (id: string) => void): Section {
  return {
    key: "sets",
    heading: "Sets",
    chips: true,
    rows: sets.list.map((x) => ({
      value: `set-${x.id}`,
      node: (
        <>
          <Layers />
          {x.name}
          <span className="text-muted-foreground tabular-nums">{x.urls.length}</span>
        </>
      ),
      run: () => enter(x.id),
    })),
  }
}

/** "New set" was pressed: the field takes the name, and nothing else is offered. */
export function nameSection(sets: BarSets, typed: string, made: () => void): Section {
  return {
    key: "name",
    rows: [
      typed
        ? setRow("name-ok", <span className="truncate">Create {named(typed)}</span>, <Kbd>↵</Kbd>, () => { sets.submitNew(typed); made() })
        : { value: "name-hint", node: <span className="text-muted-foreground">Type a name for the set</span>, run: () => {} },
    ],
  }
}

const CHIP = "omni-chip omni-set flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-white/10 pr-1 pl-2 text-xs ring-1 ring-white/15 ring-inset"
const LEAVE = "grid size-4 place-items-center rounded-sm text-muted-foreground hover:text-foreground"

/** In the field: the name being asked for, or the set being added to. `filtered`: other chips share the field. */
export function SetChip({ sets, filtered }: { sets: BarSets; filtered: boolean }) {
  const cur = sets.current
  if (sets.asking)
    return (
      <span className={CHIP}>
        <Layers className="size-3 opacity-50" />
        New set
        <button type="button" tabIndex={-1} aria-label="Cancel new set" className={LEAVE} onClick={sets.cancelNew}>
          <X className="size-3" />
        </button>
      </span>
    )
  if (!cur) return null
  return (
    <span key={cur.id} data-set-chip className={CHIP}>
      <Layers className="size-3 opacity-50" />
      {!sets.naming && !filtered && <span className="text-muted-foreground">Adding to</span>}
      {sets.naming ? (
        <input
          autoFocus
          defaultValue={cur.name}
          maxLength={120}
          aria-label="Name of the new set"
          size={Math.max(cur.name.length, 8)}
          className="max-w-48 rounded-sm bg-background px-1 outline-1 outline-ring"
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => {
            if (e.currentTarget.value.trim()) sets.rename(cur.id, e.currentTarget.value.trim())
            sets.named()
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur()
          }}
        />
      ) : (
        <span className={cn("truncate font-medium", filtered ? "max-w-24" : "max-w-36")}>{cur.name}</span>
      )}
      <span key={cur.urls.length} className="omni-count text-muted-foreground tabular-nums">{cur.urls.length}</span>
      <button type="button" tabIndex={-1} aria-label={`Leave ${cur.name}`} className={LEAVE} onClick={sets.leave}>
        <X className="size-3" />
      </button>
    </span>
  )
}
