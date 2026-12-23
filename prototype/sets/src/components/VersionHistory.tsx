// Every capture of one address: the list in the details panel, the comparison of two of them,
// and the confirm before one is deleted. A capture is an original and never changes; a new
// capture of the address is a new version, and what differs is worked out between neighbours.
import { useState } from "react"
import { GitCompare, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { imageBase, type History, type HistoryVersion, type VersionChanges } from "@/lib/api"

const fmt = (n: number) => Math.round(n).toLocaleString("en-US")
export const versionDate = (t: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(t)
const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-ring"
const swatch = "size-3.5 shrink-0 rounded-[3px] shadow-[0_0_0_1px_rgba(255,255,255,0.14)]"

/** What changed since the version before, in a few plain lines. */
export function changeLines(c: VersionChanges | null): string[] {
  if (!c) return ["First capture"]
  if (c.same) return ["Nothing changed"]
  const lines: string[] = []
  const { added, removed } = c.palette
  if (added.length || removed.length) lines.push(`Palette: ${[added.length && `${added.length} new`, removed.length && `${removed.length} gone`].filter(Boolean).join(", ")}`)
  for (const f of c.fonts) lines.push(`${f.role}: ${f.from ?? "none"} → ${f.to ?? "none"}`)
  if (c.pageHeight) lines.push(`Height: ${fmt(c.pageHeight.from)} → ${fmt(c.pageHeight.to)} px`)
  if (c.contentWidth) lines.push(`Content width: ${c.contentWidth.from ? `${fmt(c.contentWidth.from)} px` : "none"} → ${c.contentWidth.to ? `${fmt(c.contentWidth.to)} px` : "none"}`)
  return lines.length ? lines : ["No visible design change"]
}

const SHOWN = 6

/** The versions of an address, newest first. Choosing one shows it in the panel. */
export function VersionList({ history, viewing, onView, onCompare }: { history: History; viewing: string; onView: (id: string) => void; onCompare: () => void }) {
  const [all, setAll] = useState(false)
  const rows = all ? history.versions : history.versions.slice(0, SHOWN)
  return (
    <div>
      <ul className="-mx-1 flex flex-col">
        {rows.map((v, i) => {
          const lines = changeLines(v.changes)
          return (
            <li key={v.id}>
              <button aria-current={viewing === v.id} onClick={() => onView(v.id)} className={`flex w-full items-start gap-3 rounded-md px-1 py-1.5 text-left hover:bg-secondary aria-[current=true]:bg-secondary ${focusRing}`}>
                <span className="relative h-11 w-9 shrink-0 overflow-hidden rounded-[3px] bg-card shadow-[0_0_0_1px_rgba(255,255,255,0.14)]">
                  <img src={`${imageBase(v.id)}?w=120`} alt="" loading="lazy" className="absolute inset-x-0 top-0 block w-full" />
                </span>
                <span className="min-w-0 flex-1 text-[13px]">
                  <span className="flex items-center gap-2 tabular-nums">
                    {versionDate(v.capturedAt)}
                    {i === 0 && <span className="text-xs text-muted-foreground">Latest</span>}
                  </span>
                  <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{lines.join(" · ")}</span>
                  {v.changes && !v.changes.same && (v.changes.palette.added.length > 0 || v.changes.palette.removed.length > 0) && (
                    <span aria-hidden className="mt-1 flex gap-1">
                      {v.changes.palette.removed.map((h) => (
                        <i key={"r" + h} className={swatch + " opacity-45"} style={{ background: h }} />
                      ))}
                      {v.changes.palette.removed.length > 0 && v.changes.palette.added.length > 0 && <span className="text-xs text-muted-foreground">→</span>}
                      {v.changes.palette.added.map((h) => (
                        <i key={"a" + h} className={swatch} style={{ background: h }} />
                      ))}
                    </span>
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <div className="mt-1 flex items-center gap-1">
        {history.versions.length > SHOWN && (
          <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => setAll((a) => !a)}>
            {all ? "Show fewer" : `Show all ${history.versions.length}`}
          </Button>
        )}
        <Button variant="ghost" size="xs" className="ml-auto text-muted-foreground" onClick={onCompare}>
          <GitCompare /> Compare
        </Button>
      </div>
    </div>
  )
}

function Side({ v, other }: { v: HistoryVersion; other: HistoryVersion }) {
  const same = (a: unknown, b: unknown) => a === b
  const row = (label: string, value: string, differs: boolean) => (
    <div className="flex gap-3 text-[13px]">
      <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
      <dd className={"tabular-nums [overflow-wrap:anywhere] " + (differs ? "font-medium" : "")}>{value}</dd>
    </div>
  )
  return (
    <div className="min-w-0 flex-1">
      <ScrollArea className="h-72 rounded-md bg-card shadow-[0_0_0_1px_rgba(255,255,255,0.14)]">
        <img src={`${imageBase(v.id)}?w=480`} alt={`Capture of ${versionDate(v.capturedAt)}`} className="block w-full" />
      </ScrollArea>
      <div aria-hidden className="mt-3 flex h-6 overflow-hidden rounded shadow-[0_0_0_1px_rgba(255,255,255,0.09)]">
        {v.palette.map((h) => (
          <i key={h} className="h-full flex-1" style={{ background: h }} />
        ))}
      </div>
      <dl className="mt-3 flex flex-col gap-1.5">
        {row("Headings", v.headingFont ?? "None found", !same(v.headingFont, other.headingFont))}
        {row("Body", v.bodyFont ?? "Not detected", !same(v.bodyFont, other.bodyFont))}
        {row("Height", v.pageHeight ? `${fmt(v.pageHeight)} px` : "Unknown", !same(v.pageHeight, other.pageHeight))}
        {row("Content width", v.contentWidth ? `${fmt(v.contentWidth)} px` : "Unknown", !same(v.contentWidth, other.contentWidth))}
        {row("Screenshot", `${fmt(v.width)} × ${fmt(v.height)} px`, !same(v.height, other.height))}
      </dl>
    </div>
  )
}

/** Two versions side by side. Values that differ are set heavier. */
export function CompareDialog({ history, initial, onClose }: { history: History; initial: string; onClose: () => void }) {
  const list = history.versions
  const at = Math.max(0, list.findIndex((v) => v.id === initial))
  // the version in view against the one before it; the oldest against the one after
  const [left, setLeft] = useState(list[at + 1]?.id ?? list[at - 1]?.id ?? list[0]!.id)
  const [right, setRight] = useState(list[at]!.id)
  const a = list.find((v) => v.id === left)!
  const b = list.find((v) => v.id === right)!
  const pick = (value: string, set: (id: string) => void, label: string) => (
    <select aria-label={label} value={value} onChange={(e) => set(e.target.value)} className={`h-8 w-full rounded-md border border-input bg-background px-2 text-[13px] ${focusRing}`}>
      {list.map((v) => (
        <option key={v.id} value={v.id}>
          {versionDate(v.capturedAt)}
        </option>
      ))}
    </select>
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Compare versions</DialogTitle>
          <DialogDescription>Values that differ are set heavier.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-4 max-sm:flex-col">
          <div className="min-w-0 flex-1">
            {pick(left, setLeft, "Left version")}
            <div className="mt-3">
              <Side v={a} other={b} />
            </div>
          </div>
          <div className="min-w-0 flex-1">
            {pick(right, setRight, "Right version")}
            <div className="mt-3">
              <Side v={b} other={a} />
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Asks before a capture is removed for good. */
export function DeleteDialog({ version, count, onCancel, onConfirm }: { version: { capturedAt: number }; count: number; onCancel: () => void; onConfirm: () => void }) {
  const only = count <= 1
  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{only ? "Delete this capture?" : "Delete this version?"}</DialogTitle>
          <DialogDescription>{only ? "It is the only capture of this address, so the card goes from the canvas. This cannot be undone." : `The capture of ${versionDate(version.capturedAt)} goes from the history. The other ${count - 1} stay. This cannot be undone.`}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" onClick={onConfirm}>
            <Trash2 /> Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
