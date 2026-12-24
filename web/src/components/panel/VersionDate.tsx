// The date is the way into the other captures: nothing about them takes room until asked for.
import { useState } from "react"
import { ChevronDown, GitCompare } from "lucide-react"

import { changeLines, versionDate } from "@/components/VersionHistory"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import { imageBase, type History, type HistoryVersion } from "@/lib/api"
import { edge, press, ring, scrolls, small } from "./ui"

const plain = (f: string | null) => (f ?? "").replace(/[\s-]+(var|variable|vf)$/i, "").toLowerCase()
/** A change you could see: not the same page read again, or a font that only lost "Variable" in its name. */
export const differs = (v: HistoryVersion) => {
  const c = v.changes
  if (!c || c.same) return false
  return c.palette.added.length + c.palette.removed.length >= 2 || c.fonts.some((f) => plain(f.from) !== plain(f.to)) || (!!c.pageHeight && Math.abs(c.pageHeight.to - c.pageHeight.from) / c.pageHeight.from > 0.1)
}
const day = (t: number) => versionDate(t).replace(/ \d{4},/, ",")

export function VersionDate({ history, viewing, date, onView, onCompare }: { history: History | null; viewing: string; date: number; onView: (id: string) => void; onCompare: () => void }) {
  const [open, setOpen] = useState(false)
  const [all, setAll] = useState(false)
  const label = versionDate(date).split(",")[0]
  if (!history || history.count < 2) return <span className="shrink-0 tabular-nums">{label}</span>
  const list = history.versions
  // the latest, the first, the one in view and each that looks different
  const shown = all ? list : list.filter((v, i) => i === 0 || i === list.length - 1 || v.id === viewing || differs(v))
  const hidden = list.length - shown.length
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button aria-label={`Versions, showing ${label}`} className={`flex shrink-0 items-center gap-1 rounded tabular-nums hover:text-foreground ${press} ${ring}`}>
          {label}
          <ChevronDown aria-hidden className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-0 rounded-[14px] p-1">
        <ScrollArea {...scrolls} viewportProps={{ className: "max-h-64 overscroll-contain [&>div]:block!" }}>
          {shown.map((v) => (
            <button key={v.id} aria-current={viewing === v.id} onClick={() => (onView(v.id), setOpen(false))} className={`flex w-full items-center gap-2.5 rounded-[10px] p-1 text-left hover:bg-secondary aria-[current=true]:bg-white/10 ${ring}`}>
              <img src={`${imageBase(v.id)}?w=120`} alt="" loading="lazy" className={`h-10 w-14 shrink-0 rounded-[6px] object-cover object-top ${edge}`} />
              <span className="min-w-0">
                <span className="block text-[13px] tabular-nums">{day(v.capturedAt)}</span>
                <span className={small + " block truncate"}>{!v.changes ? "First capture" : differs(v) ? changeLines(v.changes)[0] : "Looks the same"}</span>
              </span>
            </button>
          ))}
        </ScrollArea>
        <div className="mt-1 flex items-center gap-1 border-t pt-1">
          {(hidden > 0 || all) && (
            <Button variant="ghost" size="xs" className={press} onClick={() => setAll((a) => !a)}>
              {all ? "Fewer" : `${hidden} more`}
            </Button>
          )}
          <Button variant="ghost" size="xs" className={"ml-auto " + press} onClick={() => (setOpen(false), onCompare())}>
            <GitCompare /> Compare
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
