// The page's buttons and text set again from what was read, in the site's own font files, so they
// are elements and not pictures.
import { useEffect, useState, type CSSProperties } from "react"

import type { KeptFont, PageButton as Button, TextSample, TextStyle } from "@/lib/api"
import { ring } from "./ui"

/** The name a person would call it: the first of the list, without what font loaders add to it. */
export const familyOf = (stack: string) => stack.split(",")[0]!.replace(/["']/g, "").replace(/^__|_[0-9a-f]{6}$/g, "").replace(/_Fallback/, "").trim()

/** Whether this computer can draw it: a missing family measures the same as the fallback it becomes. */
const has = (stack: string) => {
  const name = stack.split(",")[0]!
  const c = document.createElement("canvas").getContext("2d")!
  return ["monospace", "serif"].some((base) => {
    c.font = `40px ${base}`
    const plain = c.measureText("Sphinx of black quartz 0123").width
    c.font = `40px ${name}, ${base}`
    return c.measureText("Sphinx of black quartz 0123").width !== plain
  })
}
export const missingFonts = (stacks: string[]) => [...new Set(stacks.filter((s) => !has(s)).map(familyOf))]

/** The page's set of fonts; its type leaves out add and delete without the iterable DOM library. */
const registry = () => document.fonts as unknown as Set<FontFace>

/** The capture's own name for a family, so that one installed here, or another capture's, is never taken for it. */
const own = (id: string, family: string) => `cap-${id}-${family.toLowerCase()}`
const names = (stack: string) => stack.split(",").map((n) => n.trim().replace(/^["']|["']$/g, ""))

/** Loads the font files kept with a capture. `stack` puts them ahead of a page's font list; `has` says a family is among them. */
export function useSiteFonts(id: string, fonts: KeptFont[] = []) {
  const [, ready] = useState(0)
  useEffect(() => {
    const faces = fonts.map((f, i) => new FontFace(own(id, f.family), `url(/api/captures/${id}/font/${i})`, { weight: f.weight, style: f.style, ...(f.range && { unicodeRange: f.range }) }))
    for (const face of faces) {
      registry().add(face)
      void face.load().then(() => ready((n) => n + 1), () => {})
    }
    return () => faces.forEach((face) => registry().delete(face))
  }, [id, fonts.length])
  const kept = new Set(fonts.map((f) => f.family.toLowerCase()))
  const has = (stack: string) => kept.has(names(stack)[0]!.toLowerCase())
  const stack = (list: string) => [...names(list).filter((n) => kept.has(n.toLowerCase())).map((n) => `"${own(id, n)}"`), list, "var(--font-sans)"].join(", ")
  return { has, stack }
}
type Fonts = ReturnType<typeof useSiteFonts>

const type = (s: TextStyle, fonts: Fonts): CSSProperties => ({ fontFamily: fonts.stack(s.font), fontWeight: s.weight, letterSpacing: s.spacing, textTransform: s.transform as CSSProperties["textTransform"], color: s.color })

export const buttonCss = (b: Button) =>
  [
    b.background && `background-color: ${b.background};`,
    b.image && `background-image: ${b.image};`,
    `color: ${b.color};`,
    b.border && `border: 1px solid ${b.border};`,
    `border-radius: ${b.radius >= 999 ? "999px" : b.radius + "px"};`,
    b.shadow && `box-shadow: ${b.shadow};`,
    b.style && `font: ${b.style.weight} ${b.style.size}px ${b.style.font};`,
    `height: ${b.box.height}px;`,
  ]
    .filter(Boolean)
    .join("\n")

export function LiveButtons({ buttons, copied, copy, fonts }: { buttons: Button[]; copied: string; copy: (t: string) => void; fonts: Fonts }) {
  return (
    <ul className="flex flex-col gap-2">
      {buttons.map((b, i) => {
        const css = buttonCss(b)
        return (
          <li key={i} className="overflow-hidden rounded-lg border">
            {/* on the colour it sat on: a see-through button is nothing without it */}
            <div className="grid min-h-24 place-items-center p-5" style={{ background: b.backdrop }}>
              <span className="inline-flex max-w-full items-center justify-center overflow-hidden px-3 whitespace-nowrap transition-[filter] hover:brightness-110" style={{ ...type(b.style!, fonts), width: b.box.width, height: b.box.height, fontSize: b.style!.size, borderRadius: b.radius >= 999 ? 999 : b.radius, backgroundColor: b.background ?? "transparent", backgroundImage: b.image ?? undefined, border: b.border ? `1px solid ${b.border}` : undefined, boxShadow: b.shadow ?? undefined }}>
                {b.label}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 border-t px-3 py-2 text-xs">
              <span className="truncate text-muted-foreground tabular-nums">
                {b.box.height} px tall, {b.radius >= 999 ? "round" : `${b.radius} px corners`}
              </span>
              <button onClick={() => copy(css)} className={`shrink-0 rounded font-medium hover:underline ${ring}`}>
                {copied === css ? "Copied" : "Copy CSS"}
              </button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export function LiveText({ label, sample, copied, copy, fonts }: { label: string; sample: TextSample; copied: string; copy: (t: string) => void; fonts: Fonts }) {
  const s = sample.style!
  const ratio = parseFloat(s.lineHeight) / s.size || 1.3
  const shown = Math.min(Math.max(s.size, 13), 34)
  const css = `font-family: ${s.font};\nfont-size: ${s.size}px;\nfont-weight: ${s.weight};\nline-height: ${s.lineHeight};\nletter-spacing: ${s.spacing};\ncolor: ${s.color};`
  return (
    <figure className="overflow-hidden rounded-lg border">
      <div className="p-4" style={{ background: sample.backdrop }}>
        {/* a headline is scaled to the panel, its spacing with it; its real size is said below */}
        <p className="line-clamp-3 text-pretty" style={{ ...type(s, fonts), fontSize: shown, lineHeight: ratio, letterSpacing: s.spacing === "normal" ? undefined : `${parseFloat(s.spacing) / s.size}em` }}>
          {sample.text}
        </p>
      </div>
      <figcaption className="flex items-center justify-between gap-3 border-t px-3 py-2 text-xs">
        <span className="truncate text-muted-foreground tabular-nums">
          {label}: {familyOf(s.font)}, {Math.round(s.size)} px, {s.weight}
        </span>
        <button onClick={() => copy(css)} className={`shrink-0 rounded font-medium hover:underline ${ring}`}>
          {copied === css ? "Copied" : "Copy CSS"}
        </button>
      </figcaption>
    </figure>
  )
}
