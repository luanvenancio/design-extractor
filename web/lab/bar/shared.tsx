// THROWAWAY: what the two lab pages share. Nothing in src/ imports this.
import { StrictMode, useEffect, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"

import "../../src/index.css"
import "../../src/canvas/canvas.css"
import "../../src/canvas/omni.css"
import "../../src/canvas/import.css"
import { imageBase, titleOf, type Capture, type CaptureDetail, type Item } from "../../src/lib/api"
import { savedMaterial } from "../../src/lib/omni"
import { TooltipProvider } from "../../src/components/ui/tooltip"
import { Toaster } from "../../src/components/ui/sonner"

export function mount(page: ReactNode) {
  document.documentElement.dataset.omniGlass = savedMaterial()
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <TooltipProvider delayDuration={300}>
        {page}
        <Toaster position="top-left" />
      </TooltipProvider>
    </StrictMode>
  )
}

export type Lib = { items: Item[]; captures: Capture[]; details: Map<string, CaptureDetail> }

/** The real library, read once. */
export function useLab(withDetails = false) {
  const [lib, setLib] = useState<Lib | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    const load = async () => {
      const get = async <T,>(url: string) => {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`${url} answered ${res.status}`)
        return (await res.json()) as T
      }
      const items = (await get<{ data: Item[] }>("/api/captures")).data
      const captures = items.filter((i): i is Capture => i.kind === "capture")
      const details = new Map<string, CaptureDetail>()
      if (withDetails) (await Promise.all(captures.map((c) => get<CaptureDetail>(`/api/captures/${c.id}`)))).forEach((d) => details.set(d.id, d))
      setLib({ items, captures, details })
    }
    load().catch((e: Error) => setError(e.message))
  }, [withDetails])
  return { lib, error }
}

export const thumb = (id: string, w = 480) => `${imageBase(id)}?w=${w}`

/** A plain grid standing in for the canvas behind the bar. */
export function Backdrop({ captures, extra }: { captures: Capture[]; extra?: { src: string; label: string }[] | undefined }) {
  return (
    <div className="absolute inset-0 grid auto-rows-min grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4 overflow-auto p-6 pb-40">
      {extra?.map((e) => (
        <figure key={e.src}>
          <img src={e.src} alt="" className="aspect-[4/3] w-full rounded-lg border border-ring object-cover object-top" />
          <figcaption className="mt-1 truncate text-xs text-muted-foreground">{e.label}</figcaption>
        </figure>
      ))}
      {captures.map((c) => (
        <figure key={c.id}>
          <img src={thumb(c.id)} alt="" loading="lazy" className="aspect-[4/3] w-full rounded-lg border object-cover object-top" />
          <figcaption className="mt-1 truncate text-xs text-muted-foreground">{titleOf(c)}</figcaption>
        </figure>
      ))}
    </div>
  )
}
