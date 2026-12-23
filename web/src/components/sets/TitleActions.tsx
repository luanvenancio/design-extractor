import { ArchiveRestore, Plus, Trash2, X } from "lucide-react"

import { Badge } from "@/components/reui/badge"
import { Button } from "@/components/ui/button"
import type { SetView } from "@/lib/set-ideas"
import type { Sets } from "@/lib/sets"
import { deleteSet } from "./actions"
import { ROUND_BTN } from "./chrome"

/**
 * What goes beside an open group's title, for the two kinds that are not the person's to fill: a page
 * type can be saved as a set of one's own, an archived set restored or deleted.
 */
export function TitleActions({ set, store, onSave, onClose }: { set: SetView; store: Sets; onSave: () => void; onClose: () => void }) {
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
      <Button size="icon-xs" variant="ghost" className={ROUND_BTN} aria-label="Close set" onClick={onClose}>
        <X />
      </Button>
    </span>
  )
}
