// In the details panel: the sets this capture is in.
import { Plus, X } from "lucide-react"

import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import type { Sets } from "@/lib/sets"

export function PanelSets({ store, url, onOpen, onPick }: { store: Sets; url: string; onOpen: (id: string) => void; onPick: () => void }) {
  return (
    <div data-panel-sets className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
      <span className="mr-1 text-muted-foreground">Sets</span>
      {store.setsOf(url).map((s) => (
        <Badge key={s.id} variant="outline" size="xl" radius="full" className="max-w-full gap-1 pr-1 text-xs">
          <button className="truncate" onClick={() => onOpen(s.id)}>{s.name}</button>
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
