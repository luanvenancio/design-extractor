// THROWAWAY: the real bar, held in "searching", under four lights.
import { useEffect, useState } from "react"

import { OmniBar } from "../../src/canvas/OmniBar"
import { Backdrop, mount, useLab } from "./shared"
import "./picker.css"
import "./light.css"

const VARIANTS = ["Today", "Comet", "Lap", "Top edge"] as const
const TAIL = Array.from({ length: 10 }, (_, i) => (i + 1) * 2.4)

// each layer's dash ends where the path starts, so every head is in the same place whatever its length
const dash = (len: number, path: number) => ({ strokeDasharray: `0 ${path - len} ${len} 0` })

/** Drawn over the bar, along its outline, so it travels the same distance in the same time everywhere. */
function Light({ variant }: { variant: (typeof VARIANTS)[number] }) {
  const [box, setBox] = useState<DOMRect | null>(null)
  useEffect(() => {
    let frame = 0
    const follow = () => {
      const r = document.querySelector(".omni-focus")?.getBoundingClientRect()
      if (r) setBox((b) => (b && b.width === r.width && b.height === r.height && b.x === r.x && b.y === r.y ? b : r))
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [])
  if (!box || variant === "Today") return null
  const w = box.width, h = box.height, r = 14
  const top = `M0.75 ${r} A${r} ${r} 0 0 1 ${r} 0.75 H${w - r} A${r} ${r} 0 0 1 ${w - 0.75} ${r}`
  return (
    <svg className={`light light-${variant === "Top edge" ? "top" : variant.toLowerCase()}`} width={w} height={h} style={{ left: box.x, top: box.y }} aria-hidden>
      {TAIL.map((len) =>
        variant === "Top edge" ? (
          <path key={len} d={top} pathLength={100} style={dash(len, 200)} />
        ) : (
          <rect key={len} x={0.75} y={0.75} width={w - 1.5} height={h - 1.5} rx={r} pathLength={100} style={dash(len, 100)} />
        )
      )}
    </svg>
  )
}

function Page() {
  const { lib, error } = useLab()
  const [v, setV] = useState(() => Math.min(3, Math.max(0, (Number(new URLSearchParams(location.search).get("v")) || 1) - 1)))
  useEffect(() => {
    const url = new URL(location.href)
    url.searchParams.set("v", String(v + 1))
    history.replaceState(null, "", url)
    const key = (e: KeyboardEvent) => {
      const n = Number(e.key)
      if (n >= 1 && n <= 4) setV(n - 1)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [v])
  return (
    <div className={`relative h-full overflow-hidden ${v ? "v-own" : ""}`}>
      {lib ? (
        <>
          <Backdrop captures={lib.captures.slice(0, 18)} />
          <OmniBar text="editorial serif" filter={{}} status={{ searching: true, active: true, q: "editorial serif", count: 0, slow: false }} jump={[]} options={[]} grouped={false} facets={{ fonts: [], colors: [] }} total={lib.items.length} onFilter={() => {}} onText={() => {}} onSearch={() => {}} onClear={() => {}} onCapture={() => {}} onJump={() => {}} onCommand={() => {}} />
          <Light key={v} variant={VARIANTS[v]!} />
        </>
      ) : (
        <p className="p-6 text-sm text-muted-foreground">{error || "Reading the library…"}</p>
      )}
      <nav className="proto-picker" data-position="top" aria-label="Prototype variants">
        {VARIANTS.map((name, i) => (
          <button key={name} className="proto-picker-item" {...(i === v ? { "data-active": true, "aria-current": "true" as const } : {})} style={i === v ? { background: "rgba(255,255,255,0.12)" } : undefined} onClick={() => setV(i)}>
            {name}
          </button>
        ))}
      </nav>
    </div>
  )
}

mount(<Page />)
