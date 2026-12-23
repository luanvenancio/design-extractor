import { toast } from "sonner"

import type { SetView } from "@/lib/set-ideas"
import type { Sets } from "@/lib/sets"

/** Archiving hides a set and keeps it; the toast takes it back. */
export function archiveSet(store: Sets, set: SetView) {
  store.archive(set.id, true)
  toast(`Archived “${set.name}”`, { action: { label: "Undo", onClick: () => store.archive(set.id, false) } })
}

/** Deleting is for good; the toast takes it back while it is on screen. */
export function deleteSet(store: Sets, set: SetView) {
  const undo = store.remove(set.id)
  toast(`Deleted “${set.name}”`, { action: { label: "Undo", onClick: undo } })
}
