// What sets add to the search and add bar: its rows, and the chip in its field.
import type { ReactNode } from "react"
import { Check, Layers, Plus, Search, X } from "lucide-react"
import { cn } from "cn"

import { Kbd } from "@/components/ui/kbd"
import type { ListRow, ListSets } from "@/lib/omni-list"

export type BarSets = ListSets & {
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
  cancelNew: () => void
  submitNew: (name: string) => void
}

export type Row = { value: string; node: ReactNode; hint?: ReactNode; run: () => void }

type SetRow = Extract<ListRow, { kind: "add" | "keep" | "into" | "set" | "new-set" | "name" | "try" }>
export const isSetRow = (r: ListRow): r is SetRow => ["add", "keep", "into", "set", "new-set", "name", "try"].includes(r.kind)

/** What running a row does to the bar, beside what it does to the sets. */
type Bar = { clear: () => void; done: () => void; close: () => void; search: (q: string) => void }

const named = (name: string) => <span className="font-medium">{name}</span>
const label = (children: ReactNode) => (
  <>
    <Layers />
    {children}
  </>
)

/** The rows that are about sets, as they look and what they run. */
export function drawSetRow(r: SetRow, sets: BarSets, bar: Bar): Row {
  const { value } = r
  const leave = () => {
    bar.clear()
    bar.close()
  }
  const enter = (id: string) => () => {
    bar.clear()
    sets.enter(id)
    bar.close()
  }
  switch (r.kind) {
    case "add":
      return {
        value,
        node: (
          <>
            {r.item.thumb && <img src={r.item.thumb} alt="" className="h-7 w-10 shrink-0 rounded-[3px] object-cover object-top" />}
            <span className="min-w-0">
              <span className="block truncate">{r.item.title}</span>
              {r.why && <span className="block truncate text-xs text-muted-foreground">{r.why}</span>}
            </span>
          </>
        ),
        hint: r.has ? (
          <span className="flex items-center gap-1 text-foreground">
            <Check className="size-3.5" /> Added
          </span>
        ) : (
          <span className="flex items-center gap-1">
            <Plus className="size-3.5" /> Add
          </span>
        ),
        run: () => sets.toggle(sets.current!.id, r.item.address),
      }
    case "keep": {
      const { to } = r
      if (!to)
        return {
          value,
          node: label(<span className="truncate">Save as a new set, {named(r.name)}</span>),
          hint: "You can rename it",
          run: () => {
            sets.create(r.name, r.found)
            leave()
          },
        }
      return {
        value,
        node: label(
          <span className="truncate">
            {value === "keep-cur" ? "Add all to" : "Add to"} {named(to.name)}
          </span>,
        ),
        hint: to.urls.length,
        run: () => {
          sets.add(to.id, r.found)
          bar.done()
        },
      }
    }
    case "into":
      return {
        value,
        node: label(<span className="truncate">{r.set.name}</span>),
        hint: r.set.urls.length,
        run: () => {
          if (r.saved) sets.add(r.set.id, [r.saved.address])
          else sets.captureInto(r.set.id, r.links)
          leave()
        },
      }
    case "set":
      return r.chip
        ? {
            value,
            node: label(
              <>
                {r.set.name}
                <span className="text-muted-foreground tabular-nums">{r.set.urls.length}</span>
              </>,
            ),
            run: enter(r.set.id),
          }
        : { value, node: label(<span className="truncate">{r.set.name}</span>), hint: `${r.set.urls.length} ${r.set.urls.length === 1 ? "page" : "pages"}`, run: enter(r.set.id) }
    case "new-set":
      return {
        value,
        node: label(<span className="truncate">New set {named(r.name)}</span>),
        run: () => {
          sets.create(r.name, [])
          bar.clear()
        },
      }
    case "name":
      return r.name
        ? {
            value,
            node: label(<span className="truncate">Create {named(r.name)}</span>),
            hint: <Kbd>↵</Kbd>,
            run: () => {
              sets.submitNew(r.name)
              bar.clear()
            },
          }
        : { value, node: <span className="text-muted-foreground">Type a name for the set</span>, run: () => {} }
    case "try":
      return {
        value,
        node: (
          <>
            <Search />
            {r.q}
          </>
        ),
        run: () => bar.search(r.q),
      }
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
