// Which set is open on the canvas, the Sets menu, and the camera's way there and back.
import { useEffect, useRef, useState, type RefObject } from "react"

import type { Surface } from "./engine"
import type { Layout } from "./layout"
import type { Item } from "@/lib/api"
import { pageTypeSets } from "@/lib/set-ideas"
import type { Sets } from "@/lib/sets"

export function useSetsView({ engine, layoutRef, viewportRef, store, items }: { engine: RefObject<Surface | null>; layoutRef: RefObject<Layout | null>; viewportRef: RefObject<HTMLDivElement | null>; store: Sets; items: Item[] }) {
  const [menu, setMenu] = useState(false)
  /** The set pointed at in the menu: its cards are marked on the canvas. */
  const [peek, setPeek] = useState<string | null>(null)
  const [chosen, setOpenSet] = useState<string | null>(null)
  const auto = pageTypeSets(items)
  const all = [...store.sets, ...store.archived, ...auto]
  const opened = all.find((s) => s.id === chosen)
  // deleted elsewhere, or a page type that lost its last page: nothing is open
  const openSet = opened ? chosen : null
  const peeked = openSet ? undefined : all.find((s) => s.id === peek)

  // opening a set takes the camera to its cards; closing brings it back
  const flown = useRef<string | null>(null)
  const before = useRef<ReturnType<Surface["snapshot"]> | null>(null)
  useEffect(() => {
    const s = engine.current
    if (!s || openSet === flown.current) return
    if (openSet) {
      before.current ??= s.snapshot()
      const r = layoutRef.current?.groups.get("results")
      if (r) s.flyTo(r)
    } else if (before.current) {
      s.restore(before.current)
      before.current = null
    }
    flown.current = openSet
  })

  // a press on the canvas puts the menu away
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement
      if (!viewportRef.current?.contains(t) || t.closest("[data-ui]")) return
      setMenu(false)
      setPeek(null)
    }
    window.addEventListener("pointerdown", down, true)
    return () => window.removeEventListener("pointerdown", down, true)
  }, [viewportRef])

  const closeMenu = () => {
    setMenu(false)
    setPeek(null)
  }
  return { menu, setMenu, closeMenu, setPeek, peeked, openSet, setOpenSet, opened, auto }
}
