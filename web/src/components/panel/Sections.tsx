// The parts of a long page: a list that comes over the screenshot when asked for, or stands
// beside the full page.
import { useEffect, useRef, useState } from "react"
import { List, X } from "lucide-react"

import { ScrollArea } from "@/components/ui/scroll-area"
import type { Section } from "@/lib/api"
import { edge, float, press, ring, scrolls } from "./ui"

/** What the part says first. Empty when it says nothing: the picture then speaks for itself. */
const nameOf = (s: Section) => (s.kind === "hero" ? "Hero" : s.kind === "footer" ? "Footer" : s.text.split(/[.!?|]/)[0]!.split(/\s+/).filter(Boolean).slice(0, 5).join(" "))

type SectionProps = { id: string; sections: Section[]; current: number; onGo: (i: number) => void }

/** One wide picture per part, its name under it: the name never fights the page's own text. */
export function SectionList({ id, sections, current, onGo, className = "" }: SectionProps & { className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  // keep the current one in view, without moving anything outside the list
  useEffect(() => {
    const list = box.current
    const el = list?.querySelectorAll("button")[current]
    if (list && el && (el.offsetTop < list.scrollTop || el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight)) list.scrollTop = el.offsetTop - 12
  }, [current])
  return (
    <ScrollArea {...scrolls} viewportRef={box} className={"w-[232px] " + className} viewportProps={{ className: "overscroll-contain [&>div]:block!" }}>
      <ol className="flex flex-col gap-4 px-4 py-4">
        {sections.map((s, i) => (
          <li key={i}>
            {/* as a card on the canvas behaves: a white outline under the pointer that fades in and leaves at once, the ring when selected, a slight press */}
            <button aria-current={current === i} onClick={() => onGo(i)} className={`group block w-full rounded-lg text-left motion-safe:active:scale-[0.99] ${ring}`}>
              <img src={`/api/captures/${id}/sections/${i}`} alt="" loading="lazy" className={`block h-24 w-full rounded-lg object-cover object-top group-hover:shadow-[0_0_0_2px_#1c1c1c,0_0_0_4px_rgb(255_255_255/0.35)] group-aria-[current=true]:shadow-[0_0_0_2px_#1c1c1c,0_0_0_4px_var(--ring)] ${edge}`} />
              <span className="mt-2 flex items-baseline gap-2 px-0.5 text-xs leading-4 text-muted-foreground group-aria-[current=true]:text-foreground">
                <span className="w-4 shrink-0 tabular-nums">{i + 1}</span>
                <span className="min-w-0 truncate">{nameOf(s) || `Section ${i + 1}`}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </ScrollArea>
  )
}

export function OnDemand(props: SectionProps & { startOpen: boolean }) {
  const [open, setOpen] = useState(props.startOpen)
  const name = props.sections[props.current] ? nameOf(props.sections[props.current]!) : ""
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.stopPropagation()
      setOpen(false)
    }
    window.addEventListener("keydown", key, true)
    return () => window.removeEventListener("keydown", key, true)
  }, [open])
  return (
    <>
      <nav aria-label="Sections of the page" inert={!open} className={`absolute inset-y-0 left-0 flex bg-[rgba(20,20,20,0.96)] pb-11 shadow-[1px_0_0_rgba(255,255,255,0.12)] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:translate-x-0 ${open ? "translate-x-0 opacity-100 transition-[translate,opacity] duration-200" : "pointer-events-none -translate-x-4 opacity-0 transition-[translate,opacity] duration-[120ms]"}`}>
        <SectionList {...props} current={open ? props.current : -1} className="min-h-0" />
      </nav>
      <button aria-expanded={open} data-sections onClick={() => setOpen((o) => !o)} className={`absolute bottom-2 left-2 flex h-8 max-w-[60%] items-center gap-2 rounded-[10px] px-2.5 text-xs font-medium ${float} ${press} ${ring}`}>
        {open ? <X aria-hidden className="size-3.5" /> : <List aria-hidden className="size-3.5" />}
        <span className="truncate">{open ? "Close" : name || "Sections"}</span>
        {!open && (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {props.current + 1} of {props.sections.length}
          </span>
        )}
      </button>
    </>
  )
}
