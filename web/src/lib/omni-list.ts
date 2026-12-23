// What the bar's list shows for what is typed: which sections, in which order, with which
// rows. The first row of the first section is what Enter does. OmniBar draws the rows and
// says what each one runs.
import type { Facets } from "./api"
import { EXAMPLES, MATERIALS, hasFilter, parseLinks, samePage, type Filter, type FilterOption } from "./omni"
import { suggest, type Suggestion } from "./suggest"

export type JumpItem = { id: string; title: string; sub: string; address: string; thumb?: string }
export type Command = { key: string; label: string; hint: string }

export type ListRow = { value: string } & (
  | { kind: "capture"; links: string[] }
  | { kind: "search"; q: string }
  | { kind: "chips" }
  | { kind: "here" | "jump"; item: JumpItem }
  | { kind: "suggest"; suggestion: Suggestion }
  | { kind: "command"; command: Command }
  | { kind: "look"; material: (typeof MATERIALS)[number] }
  | { kind: "appearance" }
  | { kind: "past"; q: string; recent: boolean }
  | { kind: "filter"; option: FilterOption }
)

export type ListSection = { key: string; heading?: string; chips?: boolean; rows: ListRow[] }

export type ListInput = {
  text: string
  filter: Filter
  /** results are showing or on their way */
  active: boolean
  grouped: boolean
  jump: JumpItem[]
  options: FilterOption[]
  facets: Facets
  recent: string[]
  /** the bar's look now, which is not offered again */
  material: string | undefined
}

function commandsFor({ active, grouped }: ListInput) {
  return [
    { key: "fit", label: "Fit everything", words: "fit everything all", hint: "F" },
    { key: "zoom100", label: "Zoom to 100%", words: "zoom 100 actual", hint: "" },
    { key: "group", label: grouped ? "Stop grouping" : "Group by page type", words: grouped ? "ungroup stop grouping group" : "group page type", hint: "" },
    ...(active ? [{ key: "clear", label: "Clear search", words: "clear reset", hint: "Esc" }] : []),
  ]
}

const commandRow = ({ key, label, hint }: Command): ListRow => ({ kind: "command", value: `do-${key}`, command: { key, label, hint } })

export function omniList(input: ListInput): { sections: ListSection[]; word: string; offers: Suggestion[] } {
  const { text, filter, jump, recent } = input
  const t = text.trim()
  const tl = t.toLowerCase()
  const { links, only } = parseLinks(t)
  const word = only ? "" : /\S*$/.exec(text)![0]
  const offers = suggest(word, filter, input.facets, input.options, jump)
  const offered: ListSection = { key: "suggest", rows: offers.map((suggestion, i) => ({ kind: "suggest", value: `sug-${i}`, suggestion })) }
  const search: ListSection = { key: "search", rows: [{ kind: "search", value: "search", q: t }] }
  const add: ListSection = { key: "add", rows: [{ kind: "capture", value: "capture", links }] }
  const sections: ListSection[] = []
  const done = () => ({ sections, word, offers })

  if (only) {
    const here = links.length === 1 ? jump.find((j) => j.address && samePage(j.address, links[0]!)) : undefined
    if (here) sections.push({ key: "here", rows: [{ kind: "here", value: "here", item: here }] })
    sections.push(add)
    if (links.length === 1) sections.push(search)
    return done()
  }

  if (word.startsWith("@")) {
    sections.push(offered)
    return done()
  }

  const commands = commandsFor(input)

  if (!t) {
    if (hasFilter(filter) && !input.active) sections.push({ key: "chips", rows: [{ kind: "chips", value: "chips" }] })
    const past = (recent.length ? recent : EXAMPLES).slice(0, 3)
    sections.push({
      key: "recent",
      heading: recent.length ? "Recent" : "Try",
      rows: past.map((q, i) => ({ kind: "past", value: `past-${i}`, q, recent: recent.length > 0 })),
    })
    const shows = input.options.filter((o) => filter[o.dim] !== o.key)
    if (shows.length) sections.push({ key: "filters", heading: "Show only", chips: true, rows: shows.map((option) => ({ kind: "filter", value: `show-${option.dim}-${option.key}`, option })) })
    sections.push({ key: "commands", heading: "Canvas", chips: true, rows: [...commands.map((c) => commandRow({ ...c, hint: "" })), { kind: "appearance", value: "look" }] })
    return done()
  }

  const starts = (words: string) => words.split(" ").some((w) => w.startsWith(tl))
  // typed, not listed: in the open list it is the "Clear" beside the heading
  const typed = recent.length ? [...commands, { key: "clear-recent", label: "Clear recent searches", words: "clear recent history", hint: "" }] : commands
  const cmds = tl.length < 2 ? [] : typed.filter((c) => c.label.toLowerCase().includes(tl) || starts(c.words))
  const cmdSection: ListSection = { key: "commands", heading: "Canvas", rows: cmds.map(commandRow) }
  // how the bar looks is the user's choice: typing "appearance", "frost", "glass" or "solid" offers it
  const looks = tl.length < 2 ? [] : MATERIALS.filter((m) => m.key !== input.material && ["appearance", "material", "bar", m.key].some((w) => w.startsWith(tl)))
  // "fit" or "group" typed on its own means the command, not a search for the word
  const commandFirst = !/\s/.test(t) && cmds.some((c) => starts(c.words))
  const found = jump.filter((j) => `${j.title} ${j.address}`.toLowerCase().includes(tl)).slice(0, 5)
  // "notion" is a saved site before it is the font NotionInter
  const fontOnly = offers[0]?.kind === "term" && !offers[0].swatch && found.length > 0
  // a word typed alone is a suggestion first; inside a sentence, Enter searches and Tab takes the suggestion
  const offersFirst = !commandFirst && offers.length > 0 && word === t && !fontOnly

  if (commandFirst) sections.push(cmdSection)
  if (offersFirst) sections.push(offered)
  sections.push(search)
  if (offers.length && !offersFirst) sections.push(offered)
  if (links.length) sections.push(add)
  if (found.length) sections.push({ key: "jump", heading: "Go to", rows: found.map((item, i) => ({ kind: "jump", value: `go-${i}`, item })) })
  if (!commandFirst && cmds.length) sections.push(cmdSection)
  if (looks.length) sections.push({ key: "looks", heading: "Bar appearance", rows: looks.map((material) => ({ kind: "look", value: `look-${material.key}`, material })) })
  return done()
}
