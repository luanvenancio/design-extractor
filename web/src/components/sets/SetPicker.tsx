// Add captures to sets: where the person is pointing, each set as its cover, one press to add or take out.
import { useState } from "react"
import { Check, Plus } from "lucide-react"

import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { COVER } from "./chrome"
import { cn } from "@/lib/utils"
import type { SetView } from "@/lib/set-ideas"
import type { Sets } from "@/lib/sets"

/** Where the person clicked (or the pointer was): the menu opens from there. */
export type At = { x: number; y: number }

export function SetPicker({ store, urls, at, covers, onUsed, onClose }: { store: Sets; urls: string[]; at: At; covers: (s: SetView) => string[]; onUsed: (id: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("")
  const name = q.trim()
  const shown = store.sets.filter((s) => s.name.toLowerCase().includes(name.toLowerCase()))
  const canCreate = !!name && !store.sets.some((s) => s.name.toLowerCase() === name.toLowerCase())
  // a grid of one leaves half the menu empty, so a lone set is a row
  const lone = store.sets.length === 1
  const has = (s: SetView) => urls.every((u) => s.urls.includes(u))
  return (
    <Popover open onOpenChange={(o) => !o && onClose()}>
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: at.x, top: at.y }} />
      </PopoverAnchor>
      <PopoverContent data-set-picker side="bottom" align="start" sideOffset={8} collisionPadding={12} className="w-80 gap-0 rounded-xl p-1 shadow-[0_12px_32px_rgba(0,0,0,0.5)]" onCloseAutoFocus={(e) => e.preventDefault()}>
        <Command shouldFilter={false} label="Add to set" className="bg-transparent p-0" onKeyDown={(e) => e.stopPropagation()}>
          <CommandInput autoFocus value={q} maxLength={120} onValueChange={setQ} onKeyDown={(e) => e.key === "Escape" && onClose()} placeholder="Find or name a set" />
          <CommandList className="mt-1 max-h-[min(19rem,45vh)] [&>[cmdk-list-sizer]]:grid [&>[cmdk-list-sizer]]:grid-cols-2 [&>[cmdk-list-sizer]]:gap-1">
            <CommandEmpty className="col-span-2 py-4 text-xs text-muted-foreground">Type a name to make a set</CommandEmpty>
            {shown.map((s) => {
              const pictures = covers(s)
              const tick = has(s) && (
                <span className={cn("grid size-5 shrink-0 place-items-center rounded-full bg-primary", !lone && "absolute top-1.5 right-1.5")}>
                  <Check className="size-3 text-primary-foreground!" strokeWidth={3} />
                </span>
              )
              return (
                <CommandItem
                  key={s.id}
                  value={s.id}
                  className={cn("rounded-lg p-1.5", lone ? "col-span-2 flex items-center gap-3 pr-3" : "block")}
                  onSelect={() => {
                    if (!has(s)) onUsed(s.id)
                    store.put(s.id, urls, !has(s))
                  }}
                >
                  <span className={cn("relative block", lone && "w-20 shrink-0")}>
                    <span className={`${COVER} aspect-[4/3] w-full grid-cols-2 grid-rows-2 gap-px`}>
                      {pictures.slice(0, 4).map((src) => (
                        <img key={src} src={src} alt="" className="size-full min-h-0 object-cover object-top" />
                      ))}
                    </span>
                    {!lone && tick}
                  </span>
                  <span data-slot="command-shortcut" className={cn("min-w-0 truncate text-xs font-medium", lone ? "flex-1" : "mt-1.5 block")}>
                    {s.name}
                    {lone && <span className="mt-0.5 block font-normal text-muted-foreground">{pictures.length === 1 ? "1 page" : `${pictures.length} pages`}</span>}
                  </span>
                  {lone && tick}
                </CommandItem>
              )
            })}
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
