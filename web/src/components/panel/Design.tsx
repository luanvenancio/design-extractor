// What the page looks like, as values: its colours, then its type and its shapes, each opening
// from a row.
import { useState, type ReactNode } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"

import { Badge } from "@/components/reui/badge"
import type { Look, TextSample } from "@/lib/api"
import type { Copier } from "./copied"
import { Fonts, Colours } from "./Palette"
import { LiveButtons, LiveText, missingFonts, useSiteFonts } from "./site-look"
import { edge, ring, small } from "./ui"

const radiusName = (v: number) => (v >= 999 ? "Round" : `${v} px`)

/** A piece of the page as it looked, at half its doubled size. Gone when there is none. */
function Sample({ id, what, alt, className = "" }: { id: string; what: string; alt: string; className?: string }) {
  const [missing, setMissing] = useState(false)
  if (missing) return null
  return <img srcSet={`/api/captures/${id}/sample/${what} 2x`} alt={alt} loading="lazy" onError={() => setMissing(true)} className={`max-w-full rounded-[6px] ${edge} ${className}`} />
}

type Common = { id: string; look: Look | null; facts: Parameters<typeof Colours>[0]["data"]; copier: Copier }

function Type({ id, look, facts, copier }: Common) {
  const [copied, copy] = copier
  const samples = ([["Heading", look?.samples.heading], ["Body", look?.samples.body]] as const).filter((x): x is readonly ["Heading" | "Body", TextSample] => !!x[1]?.style)
  const fonts = useSiteFonts(id, look?.fonts)
  const missing = missingFonts(samples.map(([, s]) => s.style!.font).filter((f) => !fonts.has(f)))
  // an older reading has only the pictures
  if (!samples.length)
    return (
      <div className="flex flex-col items-start gap-2">
        {look?.samples.heading && <Sample key={id + "h"} id={id} what="heading" alt="The headline as it looked" />}
        {look?.samples.body && <Sample key={id + "b"} id={id} what="body" alt="The body text as it looked" />}
        <Fonts data={facts} copier={copier} />
        <p className={small}>Pictures from an older reading. Capture again for live text.</p>
      </div>
    )
  return (
    <div className="flex flex-col gap-3">
      {samples.map(([label, s]) => (
        <LiveText key={label} label={label} sample={s} copied={copied} copy={copy} fonts={fonts} />
      ))}
      {missing.length > 0 && <p className={small}>Shown in a stand-in font: {missing.join(", ")} is not on this computer.</p>}
    </div>
  )
}

function Shape({ id, look, copier }: Common) {
  const [copied, copy] = copier
  const fonts = useSiteFonts(id, look?.fonts)
  if (!look) return <p className={small}>Not read for this capture. Capture it again.</p>
  const live = look.buttons.filter((b) => b.style && b.label)
  const missing = missingFonts(live.map((b) => b.style!.font).filter((f) => !fonts.has(f)))
  return (
    <div className="flex flex-col gap-3">
      {live.length > 0 ? (
        <LiveButtons buttons={live} copied={copied} copy={copy} fonts={fonts} />
      ) : (
        look.buttons.length > 0 && (
          <>
            <ul className="flex flex-wrap items-center gap-2">
              {look.buttons.map((_, i) => (
                <li key={id + i}>
                  <Sample id={id} what={"button" + i} alt="A button of the page" />
                </li>
              ))}
            </ul>
            <p className={small}>Pictures from an older reading. Capture again for live buttons.</p>
          </>
        )
      )}
      {missing.length > 0 && <p className={small}>Shown in a stand-in font: {missing.join(", ")} is not on this computer.</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <span className="text-muted-foreground">Corners</span>
        {look.radius.map((r) => (
          <button key={r.value} onClick={() => copy(`${r.value}px`)} className={`flex items-center gap-1.5 rounded tabular-nums ${ring}`}>
            <i aria-hidden className="size-4 border-t-2 border-l-2 border-muted-foreground" style={{ borderTopLeftRadius: Math.min(r.value, 16) }} />
            {copied === `${r.value}px` ? "Copied" : radiusName(r.value)}
          </button>
        ))}
        {!look.radius.length && "Square"}
      </div>
    </div>
  )
}

export function Design({ tags, children, onHot, ...p }: Common & { tags: string[]; onHot: (hex: string | null) => void; children?: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null)
  const rows: [string, string, ReactNode][] = [
    ["Type", p.facts.signals?.headingFont.family ?? p.facts.signals?.bodyFont.family ?? "None found", <Type {...p} />],
    ["Buttons and corners", !p.look ? "Not read" : p.look.radius[0] ? radiusName(p.look.radius[0].value) : "Square", <Shape {...p} />],
  ]
  const inside = rows.find((r) => r[0] === open)
  if (inside)
    return (
      <div className="flex flex-col gap-4">
        <button onClick={() => setOpen(null)} className={`-ml-1 flex min-h-8 items-center gap-1.5 self-start rounded-[6px] pr-2 text-[13px] font-medium ${ring}`}>
          <ChevronLeft aria-hidden className="size-4" /> {inside[0]}
        </button>
        {inside[2]}
      </div>
    )
  return (
    <div className="flex flex-col gap-5">
      <Colours data={p.facts} copier={p.copier} onHot={onHot} />
      {children}
      <ul className="-mx-2 flex flex-col border-t pt-2">
        {rows.map(([name, value]) => (
          <li key={name}>
            <button onClick={() => setOpen(name)} className={`flex min-h-11 w-full items-center gap-3 rounded-[10px] px-2 text-[13px] hover:bg-secondary ${ring}`}>
              <span>{name}</span>
              <span className="ml-auto truncate text-muted-foreground">{value}</span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
      {tags.length > 0 && (
        <ul aria-label="Tags" className="flex flex-wrap gap-1.5 border-t pt-4">
          {tags.map((t) => (
            <li key={t} className="flex">
              <Badge variant="outline" size="lg" radius="full" className="h-6 px-2.5 font-normal text-muted-foreground">
                {t}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
