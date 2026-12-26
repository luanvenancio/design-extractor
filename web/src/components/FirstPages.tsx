// What an empty canvas shows: three pages to start with, as the cards they will become.
import { useState } from "react"
import { Plus } from "lucide-react"

import { useModels } from "@/components/ModelStatus"
import { Kbd } from "@/components/ui/kbd"

/** A drawn bar or block: x, y, width, height, corner, and how light it is. */
type Shape = [x: number, y: number, w: number, h: number, r: number, light: number]

const TOP: Shape[] = [
  [12, 12, 8, 8, 4, 0.15],
  [112, 14, 20, 4, 2, 0.1],
  [138, 14, 20, 4, 2, 0.1],
  [164, 12, 24, 8, 4, 0.2],
]

const PRODUCT: Shape[] = [
  [12, 44, 104, 8, 4, 0.2],
  [12, 58, 70, 8, 4, 0.2],
  [12, 78, 88, 4, 2, 0.1],
  [12, 102, 176, 136, 4, 0.06],
]

const DENSE: Shape[] = [
  [12, 40, 92, 8, 4, 0.2],
  [12, 54, 74, 8, 4, 0.2],
  [12, 72, 92, 4, 2, 0.1],
  [12, 82, 56, 4, 2, 0.1],
  [116, 40, 72, 64, 4, 0.06],
  ...[0, 1, 2, 3, 4, 5].map((i): Shape => [12 + (i % 3) * 60, 120 + Math.floor(i / 3) * 62, 56, 56, 4, 0.06]),
]

const CENTRED: Shape[] = [
  [86, 82, 28, 28, 8, 0.15],
  [48, 126, 104, 8, 4, 0.2],
  [66, 144, 68, 4, 2, 0.1],
  [76, 164, 48, 12, 6, 0.2],
]

/** Pages worth looking at, that open for anyone. */
const PAGES = [
  { host: "linear.app", say: "A dark product page", plan: PRODUCT },
  { host: "stripe.com", say: "Dense, with a lot of colour", plan: DENSE },
  { host: "zeron.sh", say: "One idea, in the middle", plan: CENTRED },
]

export function FirstPages({ busy, onCapture }: { busy: boolean; onCapture: (url: string) => void }) {
  const [asked, setAsked] = useState("")
  const m = useModels()
  const settingUp = m.at === "setup" || m.at === "setup-stopped"
  return (
    // sized by the canvas, not the window: beside a panel or in a low window the pages shrink with it
    <div className="@container-size pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 pb-24">
      <h2 className="text-xl font-medium tracking-tight">Start with a page you like</h2>
      <p className="mt-1.5 text-center text-sm text-balance text-muted-foreground">
        Copy its address and press <Kbd>Ctrl</Kbd> <Kbd>V</Kbd> anywhere here, or try one of these.
      </p>
      <div className="mt-[min(2rem,4cqh)] grid w-full max-w-[min(640px,calc((100cqh-300px)*2.2))] min-w-[300px] grid-cols-3 gap-[min(22px,3cqw)]">
        {PAGES.map(({ host, say, plan }, i) => (
          <button key={host} data-ui type="button" disabled={busy} onClick={() => (setAsked(host), onCapture(`https://${host}`))} className="first-page group pointer-events-auto text-left outline-none" style={{ animationDelay: `${i * 45}ms` }}>
            <span className="first-shot relative flex aspect-[4/5] w-full flex-col overflow-hidden rounded-lg bg-card">
              <svg aria-hidden viewBox="0 0 200 250" fill="#fff" className="size-full">
                {[...TOP, ...plan].map(([x, y, w, h, r, light], i) => (
                  <rect key={i} x={x} y={y} width={w} height={h} rx={r} fillOpacity={light} />
                ))}
              </svg>
              {busy && asked === host && <span className="absolute inset-0 grid place-items-center bg-card/80 text-xs"><span className="g-cap working">{settingUp ? "Starts after setup" : "Starting"}</span></span>}
              <span className="absolute right-2 bottom-2 flex h-[26px] items-center gap-1 rounded-full bg-white pr-2.5 pl-2 text-[11px] font-semibold text-[#111] opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-disabled:hidden group-focus-visible:opacity-100">
                <Plus className="size-[13px]" /> Capture
              </span>
            </span>
            <span className="mt-2 block truncate px-0.5 text-[13px] font-medium">{host}</span>
            <span className="block truncate px-0.5 text-xs text-muted-foreground">{say}</span>
          </button>
        ))}
      </div>
      <p role="status" className="mt-[min(1.75rem,3cqh)] h-4 text-xs text-muted-foreground tabular-nums">
        {m.at === "setup" ? `Setting up${m.total ? ` ${Math.floor((m.done / m.total) * 100)}%` : ""}. You can add pages already.` : m.at === "setup-stopped" ? "Setting up stopped. It tries again by itself." : ""}
      </p>
    </div>
  )
}
