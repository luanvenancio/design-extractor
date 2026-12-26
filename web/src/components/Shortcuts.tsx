// The keys, by what a person wants to do. Pressing one while this is open lights it up, so it can be
// tried out: the canvas does not answer keys while a popover has them.
import { Fragment, useEffect, useState } from "react"

/** A key as it is drawn, and the KeyboardEvent.key values that light it. Gestures have none. */
type Cap = { label: string; keys?: string[]; wide?: boolean }
type Row = { what: string; caps: Cap[]; or?: Cap[] }

const k = (label: string, ...keys: string[]): Cap => ({ label, keys: keys.length ? keys : [label.toLowerCase()] })
const ctrl = k("Ctrl", "control", "meta")
const shift = k("Shift", "shift")
const by = (label: string): Cap => ({ label, wide: true })

const GROUPS: { name: string; rows: Row[] }[] = [
  {
    name: "Find and add",
    rows: [
      { what: "Search or add", caps: [k("/")], or: [ctrl, k("K")] },
      { what: "Add a link at the pointer", caps: [ctrl, k("V")] },
      ...("__native" in window ? [{ what: "Search from any app", caps: [ctrl, shift, k("Space", " ")] }] : []),
    ],
  },
  {
    name: "Move around",
    rows: [
      { what: "Zoom", caps: [ctrl, by("scroll")], or: [k("+", "+", "="), k("−", "-")] },
      { what: "Fit everything", caps: [k("F")] },
      { what: "Fly to a capture", caps: [by("double-click")] },
    ],
  },
  {
    name: "Captures",
    rows: [
      { what: "Previous, next", caps: [k("←", "arrowleft"), k("→", "arrowright")] },
      { what: "Full page", caps: [k("Space", " ")] },
      { what: "Back, or clear the search", caps: [k("Esc", "escape")] },
    ],
  },
  {
    name: "Sets",
    rows: [
      { what: "Add to a set", caps: [k("S")] },
      { what: "Select several", caps: [shift, by("click")], or: [shift, by("drag")] },
    ],
  },
]

export function Shortcuts() {
  const [down, setDown] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "Tab") e.preventDefault()
      setDown((d) => new Set(d).add(e.key.toLowerCase()))
    }
    const lift = (e: KeyboardEvent) => setDown((d) => new Set([...d].filter((x) => x !== e.key.toLowerCase())))
    const none = () => setDown(new Set())
    window.addEventListener("keydown", press, true)
    window.addEventListener("keyup", lift, true)
    window.addEventListener("blur", none)
    return () => {
      window.removeEventListener("keydown", press, true)
      window.removeEventListener("keyup", lift, true)
      window.removeEventListener("blur", none)
    }
  }, [])
  const caps = (list: Cap[]) => (
    <span className="flex items-center gap-1">
      {list.map((c) => (
        <kbd key={c.label} data-down={c.keys?.some((x) => down.has(x)) || undefined} className={c.wide ? "sc-by" : "sc-key"}>
          {c.label}
        </kbd>
      ))}
    </span>
  )
  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-5 max-sm:grid-cols-1">
      {GROUPS.map((g) => (
        <section key={g.name}>
          <h3 className="mb-1 text-xs font-medium text-muted-foreground">{g.name}</h3>
          <ul>
            {g.rows.map((r) => (
              <li key={r.what} className="flex min-h-8 items-center justify-between gap-4 text-[13px]">
                <span className="whitespace-nowrap">{r.what}</span>
                <span className="flex items-center gap-1.5">
                  {caps(r.caps)}
                  {r.or && (
                    <Fragment>
                      <span className="text-xs text-(--faint)">or</span>
                      {caps(r.or)}
                    </Fragment>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
