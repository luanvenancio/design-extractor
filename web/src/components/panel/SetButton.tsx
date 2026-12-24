import { Layers } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { SetView } from "@/lib/set-ideas"
import type { Sets } from "@/lib/sets"
import { edge, press } from "./ui"

export type PanelSetsProps = { store: Sets; url: string; covers: (s: SetView) => string[]; onPick: () => void }

/** A third action beside the other two: how many sets hold this page; the picker adds and takes out. */
export function SetButton({ store, url, covers, onPick }: PanelSetsProps) {
  const mine = store.setsOf(url)
  const names = mine.map((s) => s.name).join(", ")
  const cover = mine[0] && covers(mine[0])[0]
  return (
    <Button variant="secondary" size="sm" aria-label={names ? `In ${names}. Change sets` : "Add to a set"} title={names || undefined} className={`h-9 shrink-0 gap-2 rounded-[10px] px-3 ${press}`} onClick={onPick}>
      {cover ? <img src={cover} alt="" className={`size-5 rounded-[4px] object-cover object-top ${edge}`} /> : <Layers />}
      <span className="tabular-nums">{mine.length === 0 ? "Set" : mine.length === 1 ? "1 set" : `${mine.length} sets`}</span>
    </Button>
  )
}
