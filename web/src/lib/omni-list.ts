// What the bar's list shows for what is typed: which sections, in which order, with which
// rows. The first row of the first section is what Enter does. OmniBar draws the rows and
// says what each one runs.
import type { Facets } from "./api"
import { EXAMPLES, MATERIALS, filterLabel, hasFilter, parseLinks, samePage, type Filter, type FilterOption } from "./omni"
import { suggest, type Suggestion } from "./suggest"

export type JumpItem = { id: string; title: string; sub: string; address: string; thumb?: string }
export type Command = { key: string; label: string; hint: string }
export type ListSet = { id: string; name: string; urls: string[] }

/** What the list knows about sets. */
export type ListSets = {
  list: ListSet[]
  /** The set being added to. */
  current: ListSet | null
  /** "New set" was pressed: the field takes its name. */
  asking: boolean
  /** Addresses of what the search is showing. */
  results: string[]
  /** Saved pages with a reason to be in the current set. */
  suggestions: { id: string; why: string }[]
  /** Kinds of page, counted over what is not in the current set. */
  options: FilterOption[]
}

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
  /** a saved page, added to or taken out of the current set */
  | { kind: "add"; item: JumpItem; has: boolean; why?: string }
  /** what the search found, into a set; `to` is null for a new one */
  | { kind: "keep"; to: ListSet | null; name: string; found: string[] }
  | { kind: "into"; set: ListSet; links: string[]; saved?: JumpItem }
  /** a set to open: a chip on the empty field, a row when found by name */
  | { kind: "set"; set: ListSet; chip?: true }
  | { kind: "new-set"; name: string }
  /** the name being asked for; empty while nothing is typed */
  | { kind: "name"; name: string }
  | { kind: "try"; q: string }
)

export type ListSection = { key: string; heading?: string; chips?: boolean; rows: ListRow[] }

export type ListInput = {
  text: string
  filter: Filter
  /** results are showing or on their way */
  active: boolean
  searching: boolean
  /** the words of the search showing or on its way */
  q: string
  sets: ListSets
  jump: JumpItem[]
  options: FilterOption[]
  facets: Facets
  recent: string[]
  /** the bar's look now, which is not offered again */
  material: string | undefined
}

function commandsFor({ active }: ListInput) {
  return [
    { key: "fit", label: "Fit everything", words: "fit everything all", hint: "F" },
    { key: "zoom100", label: "Zoom to 100%", words: "zoom 100 actual", hint: "" },
    ...(active ? [{ key: "clear", label: "Clear search", words: "clear reset", hint: "Esc" }] : []),
  ]
}

const commandRow = ({ key, label, hint }: Command): ListRow => ({ kind: "command", value: `do-${key}`, command: { key, label, hint } })

export function omniList(input: ListInput): { sections: ListSection[]; first: string; word: string; offers: Suggestion[] } {
  const { text, filter, jump, recent, sets, q } = input
  const cur = sets.current
  const t = text.trim()
  const tl = t.toLowerCase()
  const { links, only } = parseLinks(t)
  const word = only ? "" : /\S*$/.exec(text)![0]
  const offers = suggest(word, filter, input.facets, input.options, jump)
  const others = sets.list.filter((x) => x.id !== cur?.id)
  const offered: ListSection = { key: "suggest", rows: offers.map((suggestion, i) => ({ kind: "suggest", value: `sug-${i}`, suggestion })) }
  const search: ListSection = { key: "search", rows: [{ kind: "search", value: "search", q: t }] }
  const add: ListSection = { key: "add", rows: [{ kind: "capture", value: "capture", links }] }
  const addRow = (item: JumpItem, why?: string): ListRow => ({ kind: "add", value: `addto-${item.id}`, item, has: cur!.urls.includes(item.address), ...(why ? { why } : {}) })
  const setRow = (set: ListSet): ListRow => ({ kind: "set", value: `set-${set.id}`, set })

  // inside a set, typing lists saved pages to add
  const addable = cur && !only && tl.length > 1 ? jump.filter((j) => `${j.title} ${j.address}`.toLowerCase().includes(tl)).slice(0, 5) : []
  // what the search is showing can be kept
  const found = input.active && !input.searching && sets.results.length > 0 && (!t || t === q) ? sets.results : null
  const newName = q ? q[0]!.toUpperCase() + q.slice(1) : filterLabel(filter) || "New set"
  const keepRow = (to: ListSet | null, value: string): ListRow => ({ kind: "keep", value, to, name: to?.name ?? newName, found: found! })

  const sections: ListSection[] = []
  const done = () => {
    const shown = sections.filter((s) => s.rows.length)
    // Enter takes the row nearest the field, except where an empty field must add nothing: while a
    // set is being filled, and with results that could all be kept
    const chips = shown.find((s) => s.key === "chips")?.rows[0]!.value
    const first = !t && !sets.asking && (cur || found) ? (chips ?? "none") : (shown[0]?.rows[0]!.value ?? "")
    return { sections: shown, first, word, offers }
  }

  if (sets.asking) {
    sections.push({ key: "name", rows: [{ kind: "name", value: t ? "name-ok" : "name-hint", name: t }] })
    return done()
  }

  if (found && !only) {
    sections.push({
      key: "keep",
      heading: `Keep ${found.length === 1 ? "this result" : `these ${found.length} results`}`,
      rows: [...(cur ? [keepRow(cur, "keep-cur")] : []), keepRow(null, "keep-new"), ...others.slice(0, 3).map((x) => keepRow(x, `keep-${x.id}`))],
    })
  }
  if (addable.length && !found) sections.push({ key: "addto", heading: `Add to ${cur!.name}`, rows: addable.map((j) => addRow(j)) })

  if (only) {
    const here = links.length === 1 ? jump.find((j) => j.address && samePage(j.address, links[0]!)) : undefined
    if (here) sections.push({ key: "here", rows: [{ kind: "here", value: "here", item: here }] })
    sections.push(add)
    sections.push({
      key: "into",
      heading: here ? "Add it to" : "Capture into",
      rows: others.slice(0, 3).map((set) => ({ kind: "into", value: `into-${set.id}`, set, links, ...(here ? { saved: here } : {}) })),
    })
    if (links.length === 1) sections.push(search)
    return done()
  }

  if (word.startsWith("@")) {
    sections.push(offered)
    return done()
  }

  const commands = commandsFor(input)

  if (!t) {
    if (cur) {
      const rows = sets.suggestions.flatMap((x) => jump.filter((j) => j.id === x.id).map((j) => addRow(j, x.why)))
      sections.push({ key: "suggested", heading: `Suggested for ${cur.name}`, rows })
    }
    if (hasFilter(filter) && !input.active) sections.push({ key: "chips", rows: [{ kind: "chips", value: "chips" }] })
    const past = (recent.length ? recent : EXAMPLES).slice(0, 3)
    // while a set is being filled, its own suggestions lead, and the kinds are counted over what could still be added
    if (!cur) {
      sections.push({ key: "recent", heading: recent.length ? "Recent" : "Try", rows: past.map((p, i) => ({ kind: "past", value: `past-${i}`, q: p, recent: recent.length > 0 })) })
      sections.push({ key: "sets", heading: "Sets", chips: true, rows: sets.list.map((x) => ({ ...setRow(x), chip: true })) })
    }
    const shows = (cur ? sets.options : input.options).filter((o) => filter[o.dim] !== o.key)
    sections.push({ key: "filters", heading: cur ? "Find more to add" : "Show only", chips: true, rows: shows.map((option) => ({ kind: "filter", value: `show-${option.dim}-${option.key}`, option })) })
    if (cur) sections.push({ key: "try", heading: "Try", chips: true, rows: past.map((p, i) => ({ kind: "try", value: `try-${i}`, q: p })) })
    else sections.push({ key: "commands", heading: "Canvas", chips: true, rows: [...commands.map((c) => commandRow({ ...c, hint: "" })), { kind: "appearance", value: "look" }] })
    return done()
  }

  // the words showing are the search on screen: what is offered for them is keeping it
  if (found) return done()

  const starts = (words: string) => words.split(" ").some((w) => w.startsWith(tl))
  // typed, not listed: in the open list it is the "Clear" beside the heading
  const typed = recent.length ? [...commands, { key: "clear-recent", label: "Clear recent searches", words: "clear recent history", hint: "" }] : commands
  const cmds = tl.length < 2 ? [] : typed.filter((c) => c.label.toLowerCase().includes(tl) || starts(c.words))
  const cmdSection: ListSection = { key: "commands", heading: "Canvas", rows: cmds.map(commandRow) }
  // how the bar looks is the user's choice: typing "appearance", "frost", "glass" or "solid" offers it
  const looks = tl.length < 2 ? [] : MATERIALS.filter((m) => m.key !== input.material && ["appearance", "material", "bar", m.key].some((w) => w.startsWith(tl)))
  // "fit" or "zoom" typed on its own means the command, not a search for the word
  const commandFirst = !/\s/.test(t) && cmds.some((c) => starts(c.words))
  const goTo = addable.length ? [] : jump.filter((j) => `${j.title} ${j.address}`.toLowerCase().includes(tl)).slice(0, 5)
  // "notion" is a saved site before it is the font NotionInter
  const fontOnly = offers[0]?.kind === "term" && !offers[0].swatch && (goTo.length > 0 || addable.length > 0)
  // a word typed alone is a suggestion first; inside a sentence, Enter searches and Tab takes the suggestion
  const offersFirst = !commandFirst && word === t && !fontOnly
  const named = tl.length > 1 ? others.filter((x) => x.name.toLowerCase().includes(tl)).slice(0, 3) : []
  const free = !cur && !sets.list.some((x) => x.name.toLowerCase() === tl)

  if (commandFirst) sections.push(cmdSection)
  if (offersFirst) sections.push(offered)
  sections.push({ key: "sets", heading: "Sets", rows: named.map(setRow) })
  sections.push(search)
  if (free) sections.push({ key: "newset", rows: [{ kind: "new-set", value: "set-new", name: t }] })
  if (offers.length && !offersFirst) sections.push(offered)
  if (links.length) sections.push(add)
  sections.push({ key: "jump", heading: "Go to", rows: goTo.map((item, i) => ({ kind: "jump", value: `go-${i}`, item })) })
  if (!commandFirst && cmds.length) sections.push(cmdSection)
  sections.push({ key: "looks", heading: "Bar appearance", rows: looks.map((material) => ({ kind: "look", value: `look-${material.key}`, material })) })
  return done()
}
