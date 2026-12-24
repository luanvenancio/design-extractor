// The captures of this address, and what differs between them.
import { GitCompare } from "lucide-react"

import { changeLines, versionDate } from "@/components/VersionHistory"
import { Button } from "@/components/ui/button"
import { imageBase, type History } from "@/lib/api"
import { differs } from "./VersionDate"
import { edge, ring, small } from "./ui"

type HistoryProps = { history: History; viewing: string; onView: (id: string) => void; onCompare: () => void }

export function Changes({ history, viewing, onView, onCompare }: HistoryProps) {
  const list = history.versions.filter((v, i) => i === 0 || i === history.versions.length - 1 || v.id === viewing || differs(v))
  const hidden = history.versions.length - list.length
  return (
    <div className="flex flex-col gap-3">
      <ul className="-mx-2 flex flex-col gap-1">
        {list.map((v) => (
          <li key={v.id}>
            <button aria-current={v.id === viewing} onClick={() => onView(v.id)} className={`flex w-full items-start gap-3 rounded-[10px] p-2 text-left hover:bg-secondary aria-[current=true]:bg-secondary ${ring}`}>
              <img src={`${imageBase(v.id)}?w=240`} alt="" loading="lazy" className={`h-14 w-20 shrink-0 rounded-[6px] object-cover object-top ${edge}`} />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-[13px] tabular-nums">{versionDate(v.capturedAt).replace(/ \d{4},/, ",")}</span>
                {(!v.changes ? ["First capture"] : differs(v) ? changeLines(v.changes) : ["Looks the same"]).map((l) => (
                  <span key={l} className={small + " leading-4"}>{l}</span>
                ))}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {hidden > 0 && <p className={small}>{hidden} more {hidden === 1 ? "capture looks" : "captures look"} the same.</p>}
      <Button variant="secondary" size="sm" className="self-start" onClick={onCompare}>
        <GitCompare /> Compare two
      </Button>
    </div>
  )
}
