// The other pages of this site: the saved ones, and a dialog to tick more of its menu's links.
import { useState } from "react"
import { Check, ListChecks } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { findSitePages, imageBase, type SitePages as Pages } from "@/lib/api"
import { edge, press, ring, scrolls, small } from "./ui"

const path = (u: string) => (URL.canParse(u) ? decodeURI(new URL(u).pathname) || "/" : u)

const pickRow = "flex cursor-pointer items-center gap-3 rounded-[10px] px-3 hover:bg-secondary has-focus-visible:ring-2 has-focus-visible:ring-ring"

/** The pages the site's menu links to, to tick and capture. Nothing is ticked in advance. */
export function CaptureDialog({ pages: given, id, host, onAdd, onClose }: { pages: Pages | null; id: string; host: string; onAdd: (urls: string[]) => Promise<boolean>; onClose: () => void }) {
  const [found, setFound] = useState<Pages | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [ticked, setTicked] = useState<string[]>([])
  const pages = found ?? given
  const list = pages?.candidates ?? []
  const every = list.length > 0 && ticked.length === list.length
  const n = ticked.length
  const find = () => {
    setBusy(true)
    setFailed("")
    findSitePages(id).then(setFound, (e: Error) => setFailed(e.message)).finally(() => setBusy(false))
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[min(640px,85vh)] flex-col gap-0 overflow-hidden rounded-[18px] p-0 sm:max-w-[440px]">
        <DialogHeader className="gap-1 px-6 pt-5 pb-4">
          <DialogTitle className="text-[17px]">Capture more pages</DialogTitle>
          <DialogDescription className="text-[13px]">From the menu of {host}. Tick the ones to keep.</DialogDescription>
        </DialogHeader>
        {list.length > 0 ? (
          <>
            <label className={pickRow + " mx-3 min-h-10 text-[13px]"}>
              <Checkbox checked={every ? true : n > 0 ? "indeterminate" : false} onCheckedChange={() => setTicked(every ? [] : list.map((c) => c.url))} />
              Select all
              <span className={small + " ml-auto tabular-nums"}>
                {n} of {list.length}
              </span>
            </label>
            <ScrollArea {...scrolls} className="mt-1 min-h-0 flex-1 border-t" viewportProps={{ className: "max-h-[min(400px,50vh)] overscroll-contain [&>div]:block!" }}>
              <ul className="flex flex-col gap-0.5 p-3">
                {list.map((c) => {
                  const on = ticked.includes(c.url)
                  return (
                    <li key={c.url}>
                      <label className={pickRow + " min-h-[52px] py-2" + (on ? " bg-secondary" : "")}>
                        <Checkbox checked={on} onCheckedChange={() => setTicked((t) => (on ? t.filter((u) => u !== c.url) : [...t, c.url]))} />
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] leading-5">{c.label}</span>
                          <span className={small + " block truncate leading-4"}>{path(c.url)}</span>
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            </ScrollArea>
          </>
        ) : (
          <div className="flex flex-col items-start gap-3 px-6 pb-4 text-[13px]">
            <p className="text-muted-foreground">{failed || (pages?.links === "unread" ? "This site's menu has not been read yet." : "Its menu has no page that is not saved already.")}</p>
            {pages?.links === "unread" && (
              <Button variant="secondary" size="sm" disabled={busy} onClick={find}>
                {busy ? "Reading the menu…" : "Find pages"}
              </Button>
            )}
          </div>
        )}
        <div className="flex justify-end gap-2 border-t px-6 py-4">
          <Button variant="ghost" size="sm" className="h-9 rounded-[10px] px-4" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" className={"h-9 min-w-36 rounded-[10px] px-4 tabular-nums " + press} disabled={n === 0} onClick={() => void onAdd(ticked).then((ok) => ok && onClose())}>
            {n === 0 ? "Capture" : `Capture ${n} ${n === 1 ? "page" : "pages"}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

type PageProps = { pages: Pages | null; onOpenPage: (id: string) => void; onDialog: () => void }

export function PagesBlock({ pages, onOpenPage, onDialog }: PageProps) {
  if (!pages) return <p className={small}>Reading the site's pages…</p>
  const more = pages.candidates.length
  return (
    <ul className="-mx-1.5 grid grid-cols-3 gap-x-1 gap-y-3">
      {pages.saved.map((s) => (
        <li key={s.id}>
          <button onClick={() => onOpenPage(s.id)} title={s.title} className={`block w-full rounded-[12px] p-1.5 text-left hover:bg-secondary ${press} ${ring}`}>
            <img src={`${imageBase(s.id)}?w=480`} alt="" loading="lazy" className={`block h-24 w-full rounded-[8px] object-cover object-top ${edge}`} />
            <span className="mt-2 block truncate px-0.5 text-xs">{s.title || path(s.url)}</span>
          </button>
        </li>
      ))}
      {(more > 0 || pages.links === "unread") && (
        <li>
          <button onClick={onDialog} aria-haspopup="dialog" className={`group block w-full rounded-[12px] p-1.5 text-left hover:bg-secondary ${press} ${ring}`}>
            {/* a small checklist: what opens is a list to tick, not one page to add */}
            <span aria-hidden className="flex h-24 w-full flex-col justify-center gap-2.5 rounded-[8px] bg-secondary px-4 group-hover:bg-muted">
              {[true, true, false].map((on, i) => (
                <span key={i} className="flex items-center gap-2">
                  <span className={`grid size-3.5 shrink-0 place-items-center rounded-[4px] border ${on ? "border-foreground bg-foreground text-background" : "border-input"}`}>{on && <Check className="size-2.5" strokeWidth={4} />}</span>
                  <span className={`h-1.5 rounded-full bg-border ${["w-full", "w-2/3", "w-4/5"][i]}`} />
                </span>
              ))}
            </span>
            <span className="mt-2 flex items-center gap-1.5 px-0.5 text-xs font-medium">
              <ListChecks aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{more ? `Choose from ${more}` : "Find pages"}</span>
            </span>
          </button>
        </li>
      )}
      {!pages.saved.length && !more && pages.links === "read" && <li className={small + " col-span-3 px-1.5"}>No other pages found in this site's menu.</li>}
    </ul>
  )
}
