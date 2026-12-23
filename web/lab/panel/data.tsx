// THROWAWAY: three ways to show the colours and fonts read from a site.
//   picture  nothing under the screenshot: a small button on it opens them over the picture
//   bare     no box and no labels: a strip of colour, then the fonts written out
//   ticket   one outlined card cut by hairlines, like a paint chip
import { useEffect, useState } from "react"
import { Check, X } from "lucide-react"

export type DataLayout = "picture" | "bare" | "ticket"
type Font = { family: string | null; weight: number | null }
export type Colour = { hex: string; share: number }
export type SiteData = { colors: Colour[]; signals: { headingFont: Font; bodyFont: Font; headingSize?: number | null; bodySize?: number } | null }
export type Copier = readonly [string, (text: string) => void]
type Props = { data: SiteData; copier: Copier; onHot: (hex: string | null) => void }

const ring = "outline-none focus-visible:ring-2 focus-visible:ring-ring"
const press = "transition-transform duration-[140ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.96] motion-reduce:transition-none"

const inkOn = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 140 ? "#111" : "#fff"
}
const colours = (d: SiteData) => d.colors.filter((c, i) => i < 2 || c.share >= 0.01).slice(0, 6)
const px = (v?: number | null) => (v ? `${Math.round(v)} px` : "")
const fonts = (d: SiteData) =>
  d.signals
    ? [
        { role: "Headings", font: d.signals.headingFont, size: d.signals.headingSize },
        { role: "Body", font: d.signals.bodyFont, size: d.signals.bodySize },
      ].filter((r) => r.font.family)
    : []

const pointing = (hex: string, onHot: Props["onHot"]) => ({ onPointerEnter: () => onHot(hex), onPointerLeave: () => onHot(null), onFocus: () => onHot(hex), onBlur: () => onHot(null) })

/** The fonts as words: each name copies itself. */
function FontWords({ data, copier, className }: { data: SiteData; copier: Copier; className: string }) {
  const [copied, copy] = copier
  const rows = fonts(data)
  if (!rows.length) return null
  const name = (f: string) => (
    <button onClick={() => copy(f)} aria-label={`Copy ${f}`} className={`rounded hover:underline hover:underline-offset-4 ${ring}`}>
      {copied === f ? "Copied" : f}
    </button>
  )
  const one = rows.length === 2 && rows[0]!.font.family === rows[1]!.font.family
  const sizes = rows.map((r) => r.size && `${px(r.size)} ${r.role.toLowerCase()}`).filter(Boolean).join(", ")
  return (
    <p className={className}>
      <span className="text-[17px] leading-6 font-semibold tracking-tight">{name(rows[0]!.font.family!)}</span>
      {!one && rows[1] && (
        <span className="text-[17px] leading-6 tracking-tight text-muted-foreground">
          {" "}
          with {name(rows[1].font.family!)}
        </span>
      )}
      {sizes && <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">{sizes}</span>}
    </p>
  )
}

// ---------- on the screenshot ----------

/** A button of colour dots on the picture; it opens the values over the bottom of the screenshot. */
export function OnPicture({ data, copier, onHot }: Props) {
  const [open, setOpen] = useState(false)
  const [copied, copy] = copier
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
  const list = colours(data)
  if (!list.length) return null
  return (
    <>
      <button
        aria-label="Colours and fonts"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        inert={open}
        className={`absolute right-2 bottom-2 flex h-8 items-center gap-2 rounded-full bg-[rgba(20,20,20,0.9)] pr-3 pl-2 text-xs font-medium shadow-[0_0_0_1px_rgba(255,255,255,0.14),0_4px_16px_rgba(0,0,0,0.4)] ${press} ${ring} ${open ? "opacity-0" : ""}`}
      >
        <span aria-hidden className="flex -space-x-1">
          {list.slice(0, 5).map((c) => (
            <i key={c.hex} className="size-4 rounded-full shadow-[0_0_0_1.5px_rgb(20,20,20),inset_0_0_0_1px_rgba(255,255,255,0.18)]" style={{ background: c.hex }} />
          ))}
        </span>
        {fonts(data)[0]?.font.family ?? "Colours"}
      </button>
      {/* it rises from the edge it sits on, and leaves faster than it came */}
      <div
        inert={!open}
        className={`absolute inset-x-2 bottom-2 z-10 rounded-[14px] bg-[rgba(20,20,20,0.94)] p-3 shadow-[0_0_0_1px_rgba(255,255,255,0.14),0_12px_32px_rgba(0,0,0,0.5)] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:translate-y-0 ${open ? "translate-y-0 opacity-100 transition-[translate,opacity] duration-200" : "pointer-events-none translate-y-2 opacity-0 transition-[translate,opacity] duration-[120ms]"}`}
      >
        <div className="flex items-start gap-3">
          <FontWords data={data} copier={copier} className="min-w-0 flex-1" />
          <button aria-label="Close colours and fonts" onClick={() => setOpen(false)} className={`ml-auto grid size-7 shrink-0 place-items-center rounded-[8px] text-muted-foreground hover:bg-white/8 hover:text-foreground ${press} ${ring}`}>
            <X aria-hidden className="size-4" />
          </button>
        </div>
        <ul className="mt-3 flex justify-between gap-1">
          {list.map((c) => (
            <li key={c.hex}>
              <button aria-label={`Copy ${c.hex}`} onClick={() => copy(c.hex)} {...pointing(c.hex, onHot)} className={`flex w-[68px] flex-col items-center gap-1.5 rounded-[10px] py-1 ${press} ${ring}`}>
                <i className="grid size-9 place-items-center rounded-full shadow-[inset_0_0_0_1px_rgba(255,255,255,0.18)]" style={{ background: c.hex, color: inkOn(c.hex) }}>
                  {copied === c.hex && <Check aria-label="Copied" className="size-4" />}
                </i>
                <span className="font-mono text-[11px] text-muted-foreground">{c.hex.slice(1)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}

// ---------- no card ----------

function Bare({ data, copier, onHot }: Props) {
  const [copied, copy] = copier
  const [over, setOver] = useState<Colour | null>(null)
  const list = colours(data)
  return (
    <div className="flex flex-col gap-4">
      <div className="relative" onPointerLeave={() => setOver(null)}>
        {/* the value of the colour pointed at, said above it: nothing is written until asked */}
        {over && (
          <span className="pointer-events-none absolute -top-6 right-0 font-mono text-xs text-muted-foreground tabular-nums">
            {copied === over.hex ? "Copied " : ""}
            {over.hex} · {(over.share * 100).toFixed(over.share < 0.1 ? 1 : 0)}%
          </span>
        )}
        <div className="flex h-12 gap-px">
          {list.map((c) => (
            <button
              key={c.hex}
              aria-label={`Copy ${c.hex}`}
              onClick={() => copy(c.hex)}
              onPointerEnter={() => (setOver(c), onHot(c.hex))}
              onPointerLeave={() => onHot(null)}
              onFocus={() => (setOver(c), onHot(c.hex))}
              onBlur={() => (setOver(null), onHot(null))}
              className={`grid min-w-6 place-items-center shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] transition-[border-radius] duration-150 first:rounded-l-full last:rounded-r-full hover:rounded-[14px] ${ring}`}
              style={{ background: c.hex, color: inkOn(c.hex), flex: `${Math.sqrt(c.share)} 1 0` }}
            >
              {copied === c.hex && <Check aria-label="Copied" className="size-4" />}
            </button>
          ))}
        </div>
      </div>
      <FontWords data={data} copier={copier} className="" />
    </div>
  )
}

// ---------- another card ----------

function Ticket({ data, copier, onHot }: Props) {
  const [copied, copy] = copier
  const list = colours(data)
  const rows = fonts(data)
  return (
    <div className="overflow-hidden rounded-[14px] border border-white/14">
      <ul className="flex divide-x divide-white/14">
        {list.map((c) => (
          <li key={c.hex} className="min-w-0 flex-1">
            <button aria-label={`Copy ${c.hex}`} onClick={() => copy(c.hex)} {...pointing(c.hex, onHot)} className={`group block w-full p-1.5 pb-2 text-center outline-none hover:bg-white/6 focus-visible:bg-white/10`}>
              <i className="grid h-14 place-items-center rounded-[8px] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)]" style={{ background: c.hex, color: inkOn(c.hex) }}>
                {copied === c.hex && <Check aria-label="Copied" className="size-4" />}
              </i>
              <span className="mt-2 block font-mono text-[11px] text-muted-foreground group-hover:text-foreground">{c.hex.slice(1)}</span>
            </button>
          </li>
        ))}
      </ul>
      {rows.length > 0 && (
        <div className="flex divide-x divide-white/14 border-t border-white/14">
          {rows.map((r) => (
            <button key={r.role} aria-label={`Copy ${r.font.family}`} onClick={() => copy(r.font.family!)} className="min-w-0 flex-1 px-3 py-2.5 text-left outline-none hover:bg-white/6 focus-visible:bg-white/10">
              <span className="block truncate text-[17px] leading-6 font-semibold tracking-tight">{copied === r.font.family ? "Copied" : r.font.family}</span>
              <span className="block text-xs text-muted-foreground tabular-nums">{[r.role, px(r.size), r.font.weight].filter(Boolean).join(" · ")}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function SiteFacts({ layout, ...props }: Props & { layout: Exclude<DataLayout, "picture"> }) {
  return layout === "bare" ? <Bare {...props} /> : <Ticket {...props} />
}
