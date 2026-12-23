// PROTOTYPE. The pieces of UI that sets are made of.
import { useState } from "react"
import { Archive, ArchiveRestore, Check, ChevronDown, Ellipsis, Pencil, Plus, Trash2, X } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ROUND_BTN, SCROLL } from "./chrome"
import type { CSet, Sets } from "./store"

const FLOAT = "rounded-lg border border-input bg-background shadow-[0_8px_24px_rgba(0,0,0,0.4)]"

/** Archiving hides a set and keeps it; the toast takes it back. */
export function archiveSet(store: Sets, set: CSet) {
  store.archive(set.id, true)
  toast(`Archived “${set.name}”`, { action: { label: "Undo", onClick: () => store.archive(set.id, false) } })
}

/** Deleting is for good; the toast takes it back while it is on screen. */
export function deleteSet(store: Sets, set: CSet) {
  const undo = store.remove(set.id)
  toast(`Deleted “${set.name}”`, { action: { label: "Undo", onClick: undo } })
}


/** Where the person clicked (or the pointer was): the menu opens from there. */
export type At = { x: number; y: number }

/** Add captures to sets: at the click, each set as its cover, one press to add or take out. */
export function Picker({ store, urls, at, covers, onUsed, onClose }: { store: Sets; urls: string[]; at: At; covers: (s: CSet) => string[]; onUsed: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("")
  const name = q.trim()
  const shown = store.sets.filter((s) => s.name.toLowerCase().includes(name.toLowerCase()))
  const canCreate = !!name && !store.sets.some((s) => s.name.toLowerCase() === name.toLowerCase())
  const has = (s: CSet) => urls.every((u) => s.urls.includes(u))
  return (
    <Popover open onOpenChange={(o) => !o && onClose()}>
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: at.x, top: at.y }} />
      </PopoverAnchor>
      <PopoverContent side="bottom" align="start" sideOffset={8} collisionPadding={12} className="w-80 gap-0 rounded-xl p-1 shadow-[0_12px_32px_rgba(0,0,0,0.5)]" onCloseAutoFocus={(e) => e.preventDefault()}>
        <Command shouldFilter={false} label="Add to set" className="bg-transparent p-0" onKeyDown={(e) => e.stopPropagation()}>
          <CommandInput autoFocus value={q} onValueChange={setQ} onKeyDown={(e) => e.key === "Escape" && onClose()} placeholder="Find or name a set" />
          <CommandList className="mt-1 max-h-[min(19rem,45vh)] [&>[cmdk-list-sizer]]:grid [&>[cmdk-list-sizer]]:grid-cols-2 [&>[cmdk-list-sizer]]:gap-1">
            <CommandEmpty className="col-span-2 py-4 text-xs text-muted-foreground">Type a name to make a set</CommandEmpty>
            {shown.map((s) => (
              <CommandItem
                key={s.id}
                value={s.id}
                className="block rounded-lg p-1.5"
                onSelect={() => {
                  if (!has(s)) onUsed(s.id)
                  store.put(s.id, urls, !has(s))
                }}
              >
                <span className="relative block">
                  <span className="grid aspect-[4/3] w-full grid-cols-2 grid-rows-2 gap-px overflow-hidden rounded-md bg-card ring-1 ring-foreground/10">
                    {covers(s).map((src) => (
                      <img key={src} src={src} alt="" className="size-full min-h-0 object-cover object-top" />
                    ))}
                  </span>
                  {has(s) && (
                    <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-primary">
                      <Check className="size-3 text-primary-foreground!" strokeWidth={3} />
                    </span>
                  )}
                </span>
                <span data-slot="command-shortcut" className="mt-1.5 block truncate text-xs font-medium">
                  {s.name}
                </span>
              </CommandItem>
            ))}
            {canCreate && (
              <CommandItem
                value="new"
                className="col-span-2 h-8 rounded-md px-2 py-0"
                onSelect={() => {
                  onUsed(store.create(name, urls))
                  setQ("")
                }}
              >
                <Plus />
                <span data-slot="command-shortcut" className="min-w-0 flex-1 truncate text-[13px]">
                  New set “{name}”
                </span>
              </CommandItem>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function SelectionBar({ count, onSets, onClear }: { count: number; onSets: () => void; onClear: () => void }) {
  return (
    <div data-ui className={`absolute bottom-[64px] left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 py-1 pr-1 pl-3 text-xs whitespace-nowrap ${FLOAT}`}>
      <span className="tabular-nums">{count} selected</span>
      <Button size="xs" variant="secondary" onClick={onSets}>
        Add to set <Kbd>S</Kbd>
      </Button>
      <Button size="icon-xs" variant="ghost" className={ROUND_BTN} aria-label="Clear selection" onClick={onClear}>
        <X />
      </Button>
    </div>
  )
}

/**
 * What goes beside an open group's title, for the two kinds that are not the person's to fill: a page
 * type can be saved as a set of one's own, an archived set restored or deleted.
 */
export function TitleActions({ set, store, onSave, onClose }: { set: CSet; store: Sets; onSave: () => void; onClose: () => void }) {
  return (
    <span data-ui className="set-title-actions">
      <Badge variant="outline">{set.auto ? "Automatic" : "Archived"}</Badge>
      {set.auto ? (
        <Button size="xs" variant="secondary" onClick={onSave}>
          <Plus /> Save as set
        </Button>
      ) : (
        <>
          <Button size="xs" variant="secondary" onClick={() => store.archive(set.id, false)}>
            <ArchiveRestore /> Restore
          </Button>
          <Button size="icon-xs" variant="ghost" className={ROUND_BTN} aria-label="Delete set" title="Delete set (the captures stay)" onClick={() => { deleteSet(store, set); onClose() }}>
            <Trash2 />
          </Button>
        </>
      )}
      <Button size="icon-xs" variant="ghost" className={ROUND_BTN} aria-label="Close" onClick={onClose}>
        <X />
      </Button>
    </span>
  )
}

/** In the details panel: the sets this capture is in. */
export function PanelSets({ store, url, onOpen, onPick }: { store: Sets; url: string; onOpen: (id: string) => void; onPick: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-4 pt-3 text-xs">
      <span className="mr-1 text-muted-foreground">Sets</span>
      {store.setsOf(url).map((s) => (
        <Badge key={s.id} variant="outline" size="xl" radius="full" className="gap-1 pr-1 text-xs">
          <button onClick={() => onOpen(s.id)}>{s.name}</button>
          <button aria-label={`Take out of ${s.name}`} className="text-muted-foreground hover:text-foreground" onClick={() => store.put(s.id, [url], false)}>
            <X className="size-3" />
          </button>
        </Badge>
      ))}
      <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={onPick}>
        <Plus /> Add
      </Button>
    </div>
  )
}

/** The menu under the top right bar, exactly as wide as it. It sits inside the bar, which gives it that width. */
export function SetsShelf({ store, current, covers, auto, onPick, onPeek, onNew }: { auto: CSet[]; store: Sets; current: string | null; covers: (s: CSet) => string[]; onPick: (id: string) => void; onPeek: (id: string | null) => void; onNew: () => void }) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  // opened while a page type is showing, the menu starts on the types
  const [tab, setTab] = useState<"sets" | "types">(current?.startsWith("auto:") ? "types" : "sets")
  const tile = (s: CSet) => (
    <div key={s.id} className="relative">
      <button onClick={() => onPick(s.id)} onMouseEnter={() => onPeek(s.id)} onFocus={() => onPeek(s.id)} className={`w-full rounded-md p-1.5 text-left hover:bg-secondary ${current === s.id ? "bg-secondary" : ""}`}>
        <span className={`grid h-20 grid-cols-4 gap-0.5 overflow-hidden rounded-md bg-card shadow-[0_0_0_1px_rgba(255,255,255,0.07)] ${s.archived ? "opacity-60" : ""}`}>
          {covers(s).map((src) => (
            <img key={src} src={src} alt="" className="h-20 w-full min-w-0 object-cover object-top" />
          ))}
        </span>
        <span className="mt-1.5 flex h-5 items-center gap-2 pr-7 pl-0.5">
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{s.name}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{s.urls.length}</span>
        </span>
      </button>
      {renaming === s.id && (
        <Input
          autoFocus
          defaultValue={s.name}
          aria-label="New name"
          className="absolute right-1.5 bottom-1 left-1.5 h-7 w-auto bg-background text-[13px] dark:bg-background"
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setRenaming(null)}
          onKeyDown={(e) => {
            e.stopPropagation()
            const name = e.currentTarget.value.trim()
            if (e.key === "Enter" && name) store.rename(s.id, name)
            if (e.key === "Enter" || e.key === "Escape") setRenaming(null)
          }}
        />
      )}
      {renaming !== s.id && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label={`Manage ${s.name}`} className={`absolute right-1.5 bottom-1.5 ${ROUND_BTN}`}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          {/* focus stays where Rename puts it, instead of going back to the ⋯ */}
          <DropdownMenuContent align="end" className="w-36" onCloseAutoFocus={(e) => e.preventDefault()}>
            {s.archived ? (
              <>
                <DropdownMenuItem onSelect={() => store.archive(s.id, false)}>
                  <ArchiveRestore /> Restore
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { onPeek(null); deleteSet(store, s) }}>
                  <Trash2 /> Delete
                </DropdownMenuItem>
              </>
            ) : (
              <>
                <DropdownMenuItem onSelect={() => setRenaming(s.id)}>
                  <Pencil /> Rename
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { onPeek(null); archiveSet(store, s) }}>
                  <Archive /> Archive
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
  return (
    <div data-ui className={`absolute top-full -right-px -left-px z-30 mt-2 flex max-h-[calc(100vh-140px)] flex-col text-left ${FLOAT}`} onMouseLeave={() => onPeek(null)}>
      <div className="p-1.5">
        <ToggleGroup type="single" size="sm" spacing={1} aria-label="Show" value={tab} onValueChange={(v) => v && setTab(v as "sets" | "types")} className="w-full rounded-lg bg-muted/60 p-0.5">
          {(["sets", "types"] as const).map((k) => (
            <ToggleGroupItem key={k} value={k} className="h-7 flex-1 rounded-md text-xs text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground">
              {k === "sets" ? "My sets" : "Page types"}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <ScrollArea className={`border-t ${SCROLL} [&>[data-slot=scroll-area-viewport]]:max-h-[calc(100vh-240px)]`}>
      <div className="flex flex-col gap-0.5 p-1.5">
        {tab === "sets" && (
          <>
        {!store.sets.length && <p className="px-1.5 py-3 text-center text-xs text-muted-foreground">No sets yet</p>}
        {store.sets.map(tile)}
        {store.archived.length > 0 && (
          <>
            <Button variant="ghost" size="sm" className="mt-1 w-full justify-start text-muted-foreground" aria-expanded={showArchived} onClick={() => setShowArchived((v) => !v)}>
              <Archive /> Archived ({store.archived.length})
              <ChevronDown className={`ml-auto ${showArchived ? "rotate-180" : ""}`} />
            </Button>
            {showArchived && store.archived.map(tile)}
          </>
        )}
          </>
        )}
        {tab === "types" &&
          auto.map((s) => (
            <button key={s.id} onClick={() => onPick(s.id)} onMouseEnter={() => onPeek(s.id)} onFocus={() => onPeek(s.id)} className={`flex h-12 w-full shrink-0 items-center gap-3 rounded-md px-1.5 text-left hover:bg-secondary ${current === s.id ? "bg-secondary" : ""}`}>
              <span className="grid size-9 shrink-0 grid-cols-2 grid-rows-2 gap-px overflow-hidden rounded bg-card ring-1 ring-foreground/10">
                {covers(s).map((src) => (
                  <img key={src} src={src} alt="" className="size-full min-h-0 object-cover object-top" />
                ))}
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px]">{s.name}</span>
              <span className="pr-1.5 text-xs text-muted-foreground tabular-nums">{s.urls.length}</span>
            </button>
          ))}
      </div>
      </ScrollArea>
      {tab === "sets" && (
        <div className="border-t p-1.5">
          <Button size="sm" variant="ghost" className="w-full justify-start text-muted-foreground" onClick={onNew}>
            <Plus /> New set
          </Button>
        </div>
      )}
    </div>
  )
}

