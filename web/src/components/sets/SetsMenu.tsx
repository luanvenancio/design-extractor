// The menu under the top right bar: the person's sets, or the page types.
import { useState } from "react"
import { Archive, ArchiveRestore, ChevronDown, Ellipsis, Pencil, Plus, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { SetView } from "@/lib/set-ideas"
import type { Sets } from "@/lib/sets"
import { archiveSet, deleteSet } from "./actions"
import { FLOAT, ROUND_BTN } from "./chrome"

type Props = {
  store: Sets
  auto: SetView[]
  current: string | null
  /** Pictures of the pages of a set that have a card: what is counted, too. */
  covers: (s: SetView) => string[]
  onPick: (id: string) => void
  onPeek: (id: string | null) => void
  onNew: () => void
}

/** It sits inside the top right bar, which gives it that bar's width. */
export function SetsMenu({ store, auto, current, covers, onPick, onPeek, onNew }: Props) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  // opened while a page type is showing, the menu starts on the types
  const [tab, setTab] = useState<"sets" | "types">(current?.startsWith("auto:") ? "types" : "sets")

  const tile = (s: SetView) => {
    const pictures = covers(s)
    return (
      <div key={s.id} data-set={s.id} className="relative">
        <button onClick={() => onPick(s.id)} onMouseEnter={() => onPeek(s.id)} onFocus={() => onPeek(s.id)} className={`w-full rounded-md p-1.5 text-left hover:bg-secondary ${current === s.id ? "bg-secondary" : ""}`}>
          <span className={`grid h-20 grid-cols-4 gap-0.5 overflow-hidden rounded-md bg-card shadow-[0_0_0_1px_rgba(255,255,255,0.07)] ${s.archived ? "opacity-60" : ""}`}>
            {pictures.slice(0, 4).map((src) => (
              <img key={src} src={src} alt="" className="h-20 w-full min-w-0 object-cover object-top" />
            ))}
          </span>
          <span className="mt-1.5 flex h-5 items-center gap-2 pr-7 pl-0.5">
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{s.name}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{pictures.length}</span>
          </span>
        </button>
        {renaming === s.id ? (
          <Input
            autoFocus
            defaultValue={s.name}
            maxLength={120}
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
        ) : (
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
  }

  return (
    <div data-ui data-sets-menu className={`absolute top-full -right-px -left-px z-30 mt-2 flex max-h-[calc(100vh-140px)] flex-col text-left ${FLOAT}`} onMouseLeave={() => onPeek(null)}>
      <div className="p-1.5">
        <ToggleGroup type="single" size="sm" spacing={1} aria-label="Show" value={tab} onValueChange={(v) => v && setTab(v as "sets" | "types")} className="w-full rounded-lg bg-muted/60 p-0.5">
          {(["sets", "types"] as const).map((k) => (
            <ToggleGroupItem key={k} value={k} className="h-7 flex-1 rounded-md text-xs text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground">
              {k === "sets" ? "My sets" : "Page types"}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <ScrollArea className="border-t [&>[data-slot=scroll-area-viewport]]:max-h-[calc(100vh-240px)] [&>[data-slot=scroll-area-viewport]>div]:block!">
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
            auto.map((s) => {
              const pictures = covers(s)
              return (
                <button key={s.id} data-set={s.id} onClick={() => onPick(s.id)} onMouseEnter={() => onPeek(s.id)} onFocus={() => onPeek(s.id)} className={`flex h-12 w-full shrink-0 items-center gap-3 rounded-md px-1.5 text-left hover:bg-secondary ${current === s.id ? "bg-secondary" : ""}`}>
                  <span className="grid size-9 shrink-0 grid-cols-2 grid-rows-2 gap-px overflow-hidden rounded bg-card ring-1 ring-foreground/10">
                    {pictures.slice(0, 4).map((src) => (
                      <img key={src} src={src} alt="" className="size-full min-h-0 object-cover object-top" />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{s.name}</span>
                  <span className="pr-1.5 text-xs text-muted-foreground tabular-nums">{pictures.length}</span>
                </button>
              )
            })}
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
