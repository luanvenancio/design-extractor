// What an empty canvas shows: three pages to start with, as the cards they will become.
import { Plus } from "lucide-react"

import { Kbd } from "@/components/ui/kbd"

/** Pages worth looking at, that open for anyone. */
const PAGES = [
  { host: "linear.app", say: "A dark product page", plan: Product },
  { host: "stripe.com", say: "Dense, with a lot of colour", plan: Dense },
  { host: "zeron.sh", say: "One idea, in the middle", plan: Centred },
]

const bar = "rounded-full bg-white/10"
const block = "rounded-[4px] bg-white/[0.06]"

const Top = () => (
  <div className="flex items-center gap-1.5">
    <i className="size-2 rounded-full bg-white/15" />
    <i className={`${bar} ml-auto h-1 w-5`} />
    <i className={`${bar} h-1 w-5`} />
    <i className="h-2 w-6 rounded-full bg-white/20" />
  </div>
)

function Product() {
  return (
    <>
      <Top />
      <i className={`${bar} mt-6 h-2 w-3/5 !bg-white/20`} />
      <i className={`${bar} mt-1.5 h-2 w-2/5 !bg-white/20`} />
      <i className={`${bar} mt-3 h-1 w-1/2`} />
      <i className={`${block} mt-5 flex-1`} />
    </>
  )
}

function Dense() {
  return (
    <>
      <Top />
      <div className="mt-5 flex gap-3">
        <div className="flex flex-1 flex-col gap-1.5">
          <i className={`${bar} h-2 w-full !bg-white/20`} />
          <i className={`${bar} h-2 w-4/5 !bg-white/20`} />
          <i className={`${bar} mt-1 h-1 w-full`} />
          <i className={`${bar} h-1 w-3/5`} />
        </div>
        <i className={`${block} h-16 w-2/5`} />
      </div>
      <div className="mt-4 grid flex-1 grid-cols-3 gap-1.5">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <i key={i} className={block} />
        ))}
      </div>
    </>
  )
}

function Centred() {
  return (
    <>
      <Top />
      <div className="flex flex-1 flex-col items-center justify-center">
        <i className="size-7 rounded-lg bg-white/15" />
        <i className={`${bar} mt-4 h-2 w-3/5 !bg-white/20`} />
        <i className={`${bar} mt-2.5 h-1 w-2/5`} />
        <i className="mt-4 h-3 w-12 rounded-full bg-white/20" />
      </div>
    </>
  )
}

export function FirstPages({ busy, onCapture }: { busy: boolean; onCapture: (url: string) => void }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 pb-24">
      <h2 className="text-xl font-medium tracking-tight">Start with a page you like</h2>
      <p className="mt-1.5 text-center text-sm text-balance text-muted-foreground">
        Copy its address and press <Kbd>Ctrl</Kbd> <Kbd>V</Kbd> anywhere here, or try one of these.
      </p>
      <div className="mt-8 grid w-full max-w-[640px] grid-cols-3 gap-[22px]">
        {PAGES.map(({ host, say, plan: Plan }, i) => (
          <button key={host} data-ui type="button" disabled={busy} onClick={() => onCapture(`https://${host}`)} className="first-page group pointer-events-auto text-left outline-none" style={{ animationDelay: `${i * 45}ms` }}>
            <span className="first-shot relative flex aspect-[4/5] w-full flex-col overflow-hidden rounded-lg bg-card p-3 [&_i]:block">
              <Plan />
              <span className="absolute right-2 bottom-2 flex h-[26px] items-center gap-1 rounded-full bg-white pr-2.5 pl-2 text-[11px] font-semibold text-[#111] opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-visible:opacity-100">
                <Plus className="size-[13px]" /> Capture
              </span>
            </span>
            <span className="mt-2 block truncate px-0.5 text-[13px] font-medium">{host}</span>
            <span className="block truncate px-0.5 text-xs text-muted-foreground">{say}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
