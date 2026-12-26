// Pure layout: groups of cards packed with no overlap.
// Input is group membership and card heights; output is a rectangle per card.
// Nothing here animates. The surface moves cards toward these rectangles.

export type Rect = { x: number; y: number; w: number; h: number }

export const CARD_W = 240
export const META_H = 46
const GAP = 22
const LABEL_H = 54
const GROUP_GAP_X = 130
const GROUP_GAP_Y = 120

export type GroupInput = {
  key: string
  label: string
  ids: string[]
  ranked?: boolean
  wide?: boolean
  total?: number
  /** The site a card belongs to. Consecutive cards of one site are laid out in level rows. */
  siteOf?: (id: string) => string | undefined
}
/** Remembered column per card, per group. Cleared only when a group's size changes a lot. */
export type Sticky = Map<string, { cols: number; n: number; map: Map<string, number> }>
export type Label = { id: string; key: string; text: string; count: number }
export type Layout = {
  rects: Map<string, Rect>
  labels: Label[]
  groups: Map<string, Rect>
  bounds: Rect
}

/** The most a card may start below the shortest column before it changes column: one card, for the
 * last rows and for a site's row (which would leave a hole over it); more in the middle of a large
 * canvas, where moving one card would pass the gap on to every row below it. */
const HOLE = 260
const HOLE_INSIDE = 560

const columnsFor = (n: number, ranked?: boolean, wide?: boolean) => (wide ? Math.min(40, Math.max(1, Math.round(Math.sqrt(n * 3.4)))) : ranked ? Math.min(6, n) : n <= 2 ? n : Math.min(12, Math.max(2, Math.round(Math.sqrt(n * 1.6)))))

function block(group: GroupInput, heightOf: (id: string) => number, sticky?: Sticky, plannedOf: (id: string) => number = heightOf) {
  const total = group.total ?? group.ids.length
  let memo = group.ranked ? undefined : sticky?.get(group.key)
  if (!group.ranked && (!memo || Math.abs(total - memo.n) > memo.n * 0.3)) {
    memo = { cols: Math.max(1, columnsFor(total, false, group.wide)), n: total, map: new Map() }
    sticky?.set(group.key, memo)
  }
  const cols = memo?.cols ?? Math.max(1, columnsFor(group.ids.length, group.ranked, group.wide))
  const local = new Map<string, Rect>()
  const w = cols * (CARD_W + GAP) - GAP
  let h = 0
  if (group.ranked) {
    // rank order reads left to right, top to bottom
    let y = 0
    for (let i = 0; i < group.ids.length; i += cols) {
      const row = group.ids.slice(i, i + cols)
      row.forEach((id, k) => local.set(id, { x: k * (CARD_W + GAP), y, w: CARD_W, h: heightOf(id) }))
      y += Math.max(...row.map(heightOf)) + GAP
    }
    h = y - GAP
  } else {
    const tops = new Array(cols).fill(0)
    // Columns are chosen by the height a card will have, so one that grows while it is captured
    // makes the others move once, when it is added, and not again when it is done.
    const plan = new Array(cols).fill(0)
    const lowest = () => Math.min(...plan)
    const ids = group.ids
    for (let i = 0; i < ids.length; ) {
      // a site's pages, two or more in a row, line up level: cols at a time, in adjacent columns
      const site = group.siteOf?.(ids[i]!)
      let end = i + 1
      while (site !== undefined && end < ids.length && group.siteOf!(ids[end]!) === site) end++
      if (end - i >= 2) {
        // where the run's first row starts; the rows after it start there too, so they read as one block
        let first = -1
        for (let at = i; at < end; at += cols) {
          const chunk = ids.slice(at, Math.min(at + cols, end))
          const k = chunk.length
          const top = (s: number) => Math.max(...tops.slice(s, s + k))
          const planned = (s: number) => Math.max(...plan.slice(s, s + k))
          let start = at === i ? (memo?.map.get(chunk[0]!) ?? -1) : first
          if (start >= 0) start = Math.min(start, cols - k)
          let best = 0
          for (let s = 1; s <= cols - k; s++) if (planned(s) < planned(best) - 0.5) best = s
          // the columns it had would leave a hole over it, and others would not
          if (at === i && start >= 0 && planned(start) - Math.min(...plan.slice(start, start + k)) > HOLE && planned(best) < planned(start) - HOLE) start = best
          if (start < 0) {
            start = 0
            start = best
          }
          if (at === i) first = start
          const y = top(start)
          const py = planned(start)
          chunk.forEach((id, j) => {
            const c = start + j
            const ch = heightOf(id)
            memo?.map.set(id, c)
            local.set(id, { x: c * (CARD_W + GAP), y, w: CARD_W, h: ch })
            tops[c] = y + ch + GAP
            plan[c] = py + plannedOf(id) + GAP
          })
        }
        i = end
        continue
      }
      const id = ids[i++]!
      let c = memo?.map.get(id) ?? -1
      if (c < 0 || c >= cols || plan[c] - lowest() > (ids.length - i <= cols * 2 ? HOLE : HOLE_INSIDE)) {
        c = 0
        for (let i = 1; i < cols; i++) if (plan[i] < plan[c] - 0.5) c = i
        memo?.map.set(id, c)
      }
      const ch = heightOf(id)
      local.set(id, { x: c * (CARD_W + GAP), y: tops[c], w: CARD_W, h: ch })
      tops[c] += ch + GAP
      plan[c] += plannedOf(id) + GAP
    }
    h = Math.max(...tops) - GAP
  }
  return { local, w, h: Math.max(h, 0) }
}

export function computeLayout(groups: GroupInput[], heightOf: (id: string) => number, sticky?: Sticky, plannedOf?: (id: string) => number): Layout {
  const rects = new Map<string, Rect>()
  const groupRects = new Map<string, Rect>()
  const labels: Label[] = []
  const live = groups.filter((g) => g.ids.length)
  const results = live.find((g) => g.key === "results")
  // what a search found that the set being filled does not have, between that set and the canvas
  const matches = live.find((g) => g.key === "matches")
  const home = live.filter((g) => g.key !== "results" && g.key !== "matches")
  const blocks = home.map((g) => ({ g, ...block(g, heightOf, sticky, plannedOf) }))

  // shelves: fill rows left to right, wrapping at a width that keeps the canvas landscape
  const area = blocks.reduce((s, b) => s + (b.w + GROUP_GAP_X) * (b.h + LABEL_H + GROUP_GAP_Y), 0)
  const limit = Math.max(Math.sqrt(area * 3.4), ...blocks.map((b) => b.w))
  let x = 0
  let y = 0
  let rowH = 0
  let maxX = 0
  const place = (b: (typeof blocks)[number], gx: number, gy: number) => {
    groupRects.set(b.g.key, { x: gx, y: gy, w: b.w, h: b.h + LABEL_H })
    rects.set(`label:${b.g.key}`, { x: gx, y: gy, w: b.w, h: LABEL_H })
    if (b.g.label) labels.push({ id: `label:${b.g.key}`, key: b.g.key, text: b.g.label, count: b.g.total ?? b.g.ids.length })
    for (const [id, r] of b.local) rects.set(id, { ...r, x: gx + r.x, y: gy + LABEL_H + r.y })
  }
  for (const b of blocks) {
    if (x > 0 && x + b.w > limit) {
      x = 0
      y += rowH + GROUP_GAP_Y
      rowH = 0
    }
    place(b, x, y)
    x += b.w + GROUP_GAP_X
    maxX = Math.max(maxX, x - GROUP_GAP_X)
    rowH = Math.max(rowH, b.h + LABEL_H)
  }
  let bounds: Rect = { x: 0, y: 0, w: Math.max(maxX, 1), h: Math.max(y + rowH, 1) }

  if (matches) {
    const m = { g: matches, ...block(matches, heightOf) }
    const mx = bounds.w / 2 - m.w / 2
    const my = -(m.h + LABEL_H + GROUP_GAP_Y + 60)
    place(m, mx, my)
    const left = Math.min(bounds.x, mx)
    bounds = { x: left, y: my, w: Math.max(bounds.x + bounds.w, mx + m.w) - left, h: bounds.h - my }
  }

  // search results: one temporary group above everything, centred
  if (results) {
    const b = { g: results, ...block(results, heightOf) }
    const gx = bounds.w / 2 - b.w / 2
    const gy = (matches ? bounds.y : -60) - (b.h + LABEL_H + GROUP_GAP_Y)
    place(b, gx, gy)
    const left = Math.min(bounds.x, gx)
    bounds = { x: left, y: gy, w: Math.max(bounds.x + bounds.w, gx + b.w) - left, h: bounds.y + bounds.h - gy }
  }
  return { rects, labels, groups: groupRects, bounds }
}

/** Where a new card should go when dropped at a world point: which group, and which position in it. */
export function nearestSlot(layout: Layout, order: Map<string, string[]>, p: { x: number; y: number }): { group: string; index: number; col?: number | undefined } | null {
  let best: string | null = null
  let bestD = Infinity
  for (const [key, r] of layout.groups) {
    if (key === "results") continue
    const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w))
    const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h))
    const d = Math.hypot(dx, dy)
    if (d < bestD) {
      bestD = d
      best = key
    }
  }
  if (!best) return null
  const ids = order.get(best) ?? []
  let index = ids.length
  let col: number | undefined
  let near = Infinity
  const g = layout.groups.get(best)!
  ids.forEach((id, i) => {
    const r = layout.rects.get(id)
    if (!r) return
    const d = Math.hypot(r.x + r.w / 2 - p.x, r.y + r.h / 2 - p.y)
    if (d < near) {
      near = d
      // take this card's place, in its column; it and the cards under it move down
      index = i
      col = Math.round((r.x - g.x) / (CARD_W + GAP))
    }
  })
  return { group: best, index, col }
}
