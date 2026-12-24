// The colours and fonts read from a page.
import { Check, Copy } from "lucide-react"

import type { CaptureDetail } from "@/lib/api"
import type { Copier } from "./copied"
import { ring } from "./ui"

type Props = { data: { colors: { hex: string; share: number }[]; signals: CaptureDetail["signals"] }; copier: Copier; onHot: (hex: string | null) => void }

/** The page's own two colours, as CSS says them. Only trusted on the new reading. */
const declared = (s: CaptureDetail["signals"]) =>
  s?.bodySize === undefined ? [] : (["CSS background", "CSS text"] as const).map((label, i) => [label, s.dominantColors[i]] as const).filter(([, v]) => v && !/rgba\(0, 0, 0, 0\)|transparent/.test(v))

const swatch = "size-[18px] shrink-0 rounded shadow-[0_0_0_1px_rgba(255,255,255,0.14)]"

export function Colours({ data, copier, onHot }: Props) {
  const [copied, copy] = copier
  const list = data.colors
  if (!list.length) return null
  const all = list.map((c) => c.hex).join("\n")
  const point = (hex: string) => ({ onPointerEnter: () => onHot(hex), onFocus: () => onHot(hex), onBlur: () => onHot(null) })
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[13px] font-medium">Palette</h3>
        <button onClick={() => copy(all)} className={`flex items-center gap-1 rounded text-xs text-muted-foreground hover:text-foreground ${ring}`}>
          {copied === all ? <Check className="size-3" /> : <Copy className="size-3" />} {copied === all ? "Copied" : "Copy all"}
        </button>
      </div>
      <div aria-hidden className="flex h-9 overflow-hidden rounded-md shadow-[0_0_0_1px_rgba(255,255,255,0.09)]" onPointerLeave={() => onHot(null)}>
        {list.map((c) => (
          <i key={c.hex} onPointerEnter={() => onHot(c.hex)} onClick={() => copy(c.hex)} className="h-full min-w-[3px]" style={{ background: c.hex, flex: `${c.share} 1 0` }} />
        ))}
      </div>
      <ul className="-mx-1 mt-1.5 grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-3" onPointerLeave={() => onHot(null)}>
        {list.map((c) => (
          <li key={c.hex}>
            <button aria-label={`Copy ${c.hex}, ${(c.share * 100).toFixed(1)}% of the screenshot`} onClick={() => copy(c.hex)} {...point(c.hex)} className={`flex min-h-7 w-full items-center gap-2 rounded px-1 text-[13px] hover:bg-secondary ${ring}`}>
              <i className={swatch} style={{ background: c.hex }} />
              <span className="font-mono text-xs">{copied === c.hex ? "Copied" : c.hex}</span>
              <span className="ml-auto text-xs text-muted-foreground tabular-nums">{(c.share * 100).toFixed(c.share < 0.1 ? 1 : 0)}%</span>
            </button>
          </li>
        ))}
      </ul>
      {declared(data.signals).length > 0 && (
        <dl className="mt-2.5 grid grid-cols-[minmax(0,112px)_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-[13px]">
          {declared(data.signals).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="flex items-center gap-2">
                <i className={swatch} style={{ background: value }} />
                <button onClick={() => copy(value!)} className={`rounded font-mono text-xs hover:underline ${ring}`}>
                  {copied === value ? "Copied" : value}
                </button>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/** One line: each family with the size it is used at. A name copies itself. */
export function Fonts({ data, copier }: Pick<Props, "data" | "copier">) {
  const [copied, copy] = copier
  const s = data.signals
  if (!s) return null
  const head = { font: s.headingFont, size: s.headingSize, role: "headings" }
  const body = { font: s.bodyFont, size: s.bodySize, role: "body" }
  const one = head.font.family && head.font.family === body.font.family
  const rows = (one ? [head] : [head, body]).filter((r) => r.font.family)
  if (!rows.length) return null
  const measure = (r: typeof head) => (one ? [head, body] : [r]).filter((m) => m.size).map((m) => `${Math.round(m.size!)} px ${m.role}`).join(", ") || r.role
  return (
    <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[13px] leading-5">
      {rows.map((r) => (
        <span key={r.role} className="flex min-w-0 items-baseline gap-2">
          <button onClick={() => copy(r.font.family!)} aria-label={`Copy ${r.font.family}`} title={r.font.weight ? `Weight ${r.font.weight}` : undefined} className={`truncate rounded font-medium hover:underline hover:underline-offset-4 ${ring}`}>
            {copied === r.font.family ? "Copied" : r.font.family}
          </button>
          <span className="shrink-0 text-muted-foreground tabular-nums">{measure(r)}</span>
        </span>
      ))}
    </p>
  )
}
