import { describe, expect, it } from "bun:test";
import { omniList, type ListInput } from "../web/src/lib/omni-list";

const site = (id: string, title: string, address: string) => ({ id, title, sub: address.split("/")[0]!, address: `https://${address}` });
const tailwind = site("a", "Tailwind CSS blog", "tailwindcss.com/blog");
const linear = site("b", "Linear pricing", "linear.app/pricing");
const notion = site("c", "Notion", "notion.so");
const docs = { dim: "type" as const, key: "docs", label: "Docs", count: 3 };
const partial = { dim: "status" as const, key: "partial", label: "Partial", count: 1 };

const base: ListInput = {
  text: "",
  filter: {},
  active: false,
  searching: false,
  q: "",
  sets: { list: [], current: null, asking: false, results: [], suggestions: [], options: [] },
  recent: [],
  material: "frost",
  jump: [tailwind, linear, notion],
  options: [docs, partial],
  facets: { fonts: [{ name: "Inter", count: 4 }, { name: "NotionInter", count: 1 }], colors: ["#3b82f6"] },
};
const list = (over: Partial<ListInput> = {}) => omniList({ ...base, ...over }).sections;
/** "section: value value", which is what decides the order on screen and what Enter does */
const outline = (over: Partial<ListInput> = {}) => list(over).map((s) => `${s.key}: ${s.rows.map((r) => r.value).join(" ")}`);
const section = (key: string, over: Partial<ListInput>) => list(over).find((s) => s.key === key);
const commandKeys = (over: Partial<ListInput>) => section("commands", over)?.rows.map((r) => (r.kind === "command" ? r.command.key : r.kind));

describe("nothing typed", () => {
  it("offers examples, the filters and the canvas commands", () => {
    expect(outline()).toEqual([
      "recent: past-0 past-1 past-2",
      "filters: show-type-docs show-status-partial",
      "commands: do-fit do-zoom100 look",
    ]);
  });

  it("calls the examples Try and marks them as not removable", () => {
    const s = section("recent", {})!;
    expect(s.heading).toBe("Try");
    expect(s.rows[0]).toEqual({ kind: "past", value: "past-0", q: "dark minimalist saas landing", recent: false });
  });

  it("shows the last three searches when there are any", () => {
    const s = section("recent", { recent: ["one", "two", "three", "four"] })!;
    expect(s.heading).toBe("Recent");
    expect(s.rows).toEqual([
      { kind: "past", value: "past-0", q: "one", recent: true },
      { kind: "past", value: "past-1", q: "two", recent: true },
      { kind: "past", value: "past-2", q: "three", recent: true },
    ]);
  });

  it("puts filters and commands on chips, under their headings", () => {
    expect(list().map((s) => [s.heading, !!s.chips])).toEqual([["Try", false], ["Show only", true], ["Canvas", true]]);
  });

  it("leaves out the filter already on, and the section when none is left", () => {
    expect(section("filters", { filter: { type: "docs" } })!.rows.map((r) => r.value)).toEqual(["show-status-partial"]);
    expect(section("filters", { options: [] })).toBeUndefined();
  });

  it("offers to run waiting chips first, but not once results show them", () => {
    expect(outline({ filter: { terms: ["blue"] } })[0]).toBe("chips: chips");
    expect(section("chips", { filter: { terms: ["blue"] }, active: true })).toBeUndefined();
    expect(section("chips", {})).toBeUndefined();
  });

  it("offers to clear only when there is something to clear", () => {
    expect(commandKeys({ active: true })).toEqual(["fit", "zoom100", "clear", "appearance"]);
    const off = section("commands", { active: true })!.rows.map((r) => (r.kind === "command" ? [r.command.label, r.command.hint] : null));
    expect(off).toEqual([["Fit everything", ""], ["Zoom to 100%", ""], ["Clear search", ""], null]);
  });

  it("names the key of a command only on a typed row, not on a chip", () => {
    const hint = (text: string) => section("commands", { text, active: true })!.rows.map((r) => (r.kind === "command" ? r.command.hint : null));
    expect([hint("fit"), hint("clear")]).toEqual([["F"], ["Esc"]]);
  });

  it("treats spaces as nothing typed", () => {
    expect(outline({ text: "   " })).toEqual(outline());
  });
});

describe("links", () => {
  it("one new link can be captured or searched", () => {
    expect(outline({ text: "stripe.com" })).toEqual(["add: capture", "search: search"]);
    expect(section("add", { text: "stripe.com" })!.rows[0]).toEqual({ kind: "capture", value: "capture", links: ["stripe.com"] });
    expect(section("search", { text: " stripe.com " })!.rows[0]).toEqual({ kind: "search", value: "search", q: "stripe.com" });
  });

  it("a saved link goes to its capture first", () => {
    expect(outline({ text: "tailwindcss.com/blog" })).toEqual(["here: here", "add: capture", "search: search"]);
    expect(section("here", { text: "tailwindcss.com/blog" })!.rows[0]).toEqual({ kind: "here", value: "here", item: tailwind });
  });

  it("several links can only be captured, saved or not", () => {
    expect(outline({ text: "tailwindcss.com/blog stripe.com" })).toEqual(["add: capture"]);
  });

  it("a link among words is searched, and can still be captured", () => {
    expect(outline({ text: "pricing stripe.com" })).toEqual(["search: search", "newset: set-new", "add: capture"]);
  });

  it("an entry with no address is not a saved page", () => {
    const jump = [{ id: "z", title: "Nothing", sub: "", address: "" }];
    expect(section("here", { text: "stripe.com", jump })).toBeUndefined();
  });
});

describe("words", () => {
  it("searches, with nothing else to offer", () => {
    expect(outline({ text: "bakery" })).toEqual(["search: search", "newset: set-new"]);
  });

  it("puts the suggestion first for a word typed alone", () => {
    expect(outline({ text: "blu" })).toEqual(["suggest: sug-0", "search: search", "newset: set-new"]);
  });

  it("keeps search first inside a sentence", () => {
    expect(outline({ text: "dark blu" })).toEqual(["search: search", "newset: set-new", "suggest: sug-0"]);
  });

  it("puts a saved site before a font that only looks like it", () => {
    expect(outline({ text: "notion" })).toEqual(["search: search", "newset: set-new", "suggest: sug-0", "jump: go-0"]);
    expect(outline({ text: "inter" })).toEqual(["suggest: sug-0", "search: search", "newset: set-new"]);
  });

  it("keeps a colour or a filter first even when a site matches", () => {
    const jump = [site("d", "Blue docs", "blue.dev")];
    expect(outline({ text: "blu", jump })[0]).toBe("suggest: sug-0");
    expect(outline({ text: "docs", jump })[0]).toBe("suggest: sug-0");
  });

  it("finds captures by title or address, at most five", () => {
    const jump = Array.from({ length: 7 }, (_, i) => site(`s${i}`, `Shop ${i}`, `s${i}.example`));
    const s = section("jump", { text: "SHOP", jump })!;
    expect(s.heading).toBe("Go to");
    expect(s.rows.map((r) => r.value)).toEqual(["go-0", "go-1", "go-2", "go-3", "go-4"]);
    expect(section("jump", { text: "app/pricing" })!.rows[0]).toEqual({ kind: "jump", value: "go-0", item: linear });
  });
});

describe("commands typed", () => {
  it("runs a command typed on its own before searching for the word", () => {
    expect(outline({ text: "fit" })).toEqual(["commands: do-fit", "search: search", "newset: set-new"]);
    expect(section("commands", { text: "fit" })!.heading).toBe("Canvas");
  });

  it("searches first when the word only sits inside a command's name", () => {
    expect(outline({ text: "rything" })).toEqual(["search: search", "newset: set-new", "commands: do-fit"]);
  });

  it("searches first when more than the command was typed", () => {
    expect(outline({ text: "fit everything" })).toEqual(["search: search", "newset: set-new", "commands: do-fit"]);
  });

  it("finds a command by its other words", () => {
    expect(commandKeys({ text: "actual" })).toEqual(["zoom100"]);
  });

  it("waits for a second letter", () => {
    expect(section("commands", { text: "f" })).toBeUndefined();
  });

  it("keeps the command ahead of a suggestion for the same word", () => {
    const options = [{ dim: "type" as const, key: "fit", label: "Fitness", count: 1 }];
    expect(outline({ text: "fit", options })).toEqual(["commands: do-fit", "search: search", "newset: set-new", "suggest: sug-0"]);
  });

  it("offers clearing recent searches only when there are some", () => {
    expect(commandKeys({ text: "recent", recent: ["x"] })).toEqual(["clear-recent"]);
    expect(commandKeys({ text: "history" , recent: ["x"] })).toEqual(["clear-recent"]);
    expect(commandKeys({ text: "recent" })).toBeUndefined();
  });
});

describe("bar appearance", () => {
  const looks = (text: string, material = "frost") => section("looks", { text, material })?.rows.map((r) => r.value);

  it("offers the materials not in use", () => {
    for (const word of ["appearance", "material", "bar"]) expect(looks(word)).toEqual(["look-solid", "look-glass"]);
    expect(looks("so")).toEqual(["look-solid"]);
    expect(looks("frost")).toBeUndefined();
    expect(looks("frost", "solid")).toEqual(["look-frost"]);
  });

  it("waits for a second letter", () => {
    expect(looks("s")).toBeUndefined();
  });

  it("comes last, under its own heading", () => {
    const all = list({ text: "appearance" });
    expect(all.at(-1)!.heading).toBe("Bar appearance");
    expect(all.at(-1)!.rows[0]).toEqual({ kind: "look", value: "look-solid", material: { key: "solid", label: "Solid" } });
  });
});

describe("saved captures (@)", () => {
  it("lists only them", () => {
    expect(outline({ text: "@tail" })).toEqual(["suggest: sug-0"]);
    expect(outline({ text: "dark @" })).toEqual(["suggest: sug-0 sug-1 sug-2"]);
  });
});

describe("what Tab and a space act on", () => {
  it("is the last word typed and its suggestions", () => {
    const { word, offers } = omniList({ ...base, text: "dark blu" });
    expect([word, offers.map((o) => o.value)]).toEqual(["blu", ["blue"]]);
  });

  it("is nothing after a trailing space or for links alone", () => {
    expect(omniList({ ...base, text: "blu " }).word).toBe("");
    expect(omniList({ ...base, text: "tailwindcss.com/blog" })).toMatchObject({ word: "", offers: [] });
  });
});

describe("every command by its words", () => {
  const commands = (over: Partial<ListInput>) => section("commands", over)!.rows.map((r) => (r.kind === "command" ? r.command : null));

  it("takes a command from its second letter", () => {
    expect(commandKeys({ text: "fi" })).toEqual(["fit"]);
  });

  it("puts zoom and reset ahead of a search", () => {
    for (const [text, key, over] of [
      ["zoom", "zoom100", {}],
      ["reset", "clear", { active: true }],
    ] as const) {
      expect(outline({ ...over, text })).toEqual([`commands: do-${key}`, "search: search", "newset: set-new"]);
    }
  });

  it("shows no key for commands that have none", () => {
    expect(commands({ text: "zoom" })).toEqual([{ key: "zoom100", label: "Zoom to 100%", hint: "" }]);
    expect(commands({ text: "recent", recent: ["x"] })).toEqual([{ key: "clear-recent", label: "Clear recent searches", hint: "" }]);
  });
});

describe("what each row is", () => {
  it("says so, since that decides what it runs", () => {
    const kinds = (over: Partial<ListInput>) => list(over).map((s) => s.rows[0]!.kind);
    expect(kinds({ filter: { terms: ["red"] } })).toEqual(["chips", "past", "filter", "command"]);
    expect(kinds({ text: "blu" })).toEqual(["suggest", "search", "new-set"]);
  });
});

// ---------- sets ----------

const set = (id: string, name: string, urls: string[] = []) => ({ id, name, urls });
const atlas = set("s1", "Atlas", [linear.address]);
const folio = set("s2", "Folio ideas");
const sets = (over: Partial<ListInput["sets"]> = {}): ListInput["sets"] => ({ ...base.sets, list: [atlas, folio], ...over });
/** filling Atlas */
const filling = (over: Partial<ListInput["sets"]> = {}) => sets({ current: atlas, ...over });
const first = (over: Partial<ListInput> = {}) => omniList({ ...base, ...over }).first;
const values = (key: string, over: Partial<ListInput>) => section(key, over)?.rows.map((r) => r.value);

describe("the row Enter takes", () => {
  it("is the one nearest the field", () => {
    expect(first()).toBe("past-0");
    expect(first({ text: "blu" })).toBe("sug-0");
  });

  it("is none on an empty field while a set is being filled", () => {
    expect(first({ sets: filling() })).toBe("none");
  });

  it("is none on an empty field with results that could all be kept", () => {
    expect(first({ active: true, sets: sets({ results: [notion.address] }) })).toBe("none");
  });

  it("is still the waiting chips", () => {
    expect(first({ filter: { terms: ["blue"] }, sets: filling() })).toBe("chips");
  });
});

describe("with a set chosen", () => {
  it("offers its suggestions, more to add and examples, and no canvas commands or other sets", () => {
    const more = { dim: "type" as const, key: "saas", label: "SaaS landing", count: 2 };
    const over = { sets: filling({ suggestions: [{ id: "c", why: "Docs page" }], options: [more] }) };
    expect(outline(over)).toEqual(["suggested: addto-c", "filters: show-type-saas", "try: try-0 try-1 try-2"]);
    expect([section("suggested", over)!.heading, section("filters", over)!.heading]).toEqual(["Suggested for Atlas", "Find more to add"]);
    expect(section("suggested", over)!.rows[0]).toEqual({ kind: "add", value: "addto-c", item: notion, has: false, why: "Docs page" });
  });

  it("lists typed saved pages to add, saying which it has, in place of Go to", () => {
    const over = { text: "pricing", sets: filling() };
    expect(outline(over)).toEqual(["addto: addto-b", "search: search"]);
    expect(section("addto", over)!.rows[0]).toEqual({ kind: "add", value: "addto-b", item: linear, has: true });
  });

  it("offers no new set for typed words", () => {
    expect(section("newset", { text: "zzz", sets: filling() })).toBeUndefined();
  });
});

describe("outside a set", () => {
  it("lists the sets on the empty field", () => {
    expect(values("sets", { sets: sets() })).toEqual(["set-s1", "set-s2"]);
  });

  it("goes to a set by name, and makes one of other words", () => {
    expect(values("sets", { text: "foli", sets: sets() })).toEqual(["set-s2"]);
    expect(values("newset", { text: "Moods", sets: sets() })).toEqual(["set-new"]);
    expect(values("newset", { text: "atlas", sets: sets() })).toBeUndefined();
  });

  it("offers a link straight into a set, saved or not", () => {
    const fresh = { text: "new.example/x", sets: sets() };
    expect(outline(fresh)).toEqual(["add: capture", "into: into-s1 into-s2", "search: search"]);
    expect(section("into", fresh)!.heading).toBe("Capture into");
    expect(section("into", { text: "notion.so", sets: sets() })!.heading).toBe("Add it to");
  });
});

describe("after a search", () => {
  const found = [notion.address, tailwind.address];
  const done = { active: true, q: "docs", sets: sets({ results: found }) };

  it("keeps the results: a new set named for the search, or one there is", () => {
    const s = section("keep", { ...done, text: "docs" })!;
    expect(s.heading).toBe("Keep these 2 results");
    expect(s.rows).toEqual([
      { kind: "keep", value: "keep-new", to: null, name: "Docs", found },
      { kind: "keep", value: "keep-s1", to: atlas, name: "Atlas", found },
      { kind: "keep", value: "keep-s2", to: folio, name: "Folio ideas", found },
    ]);
    expect(outline({ ...done, text: "docs" }).length).toBe(1);
  });

  it("offers the set being filled first", () => {
    expect(values("keep", { ...done, sets: filling({ results: found }) })).toEqual(["keep-cur", "keep-new", "keep-s2"]);
  });

  it("keeps the rest of the list on an empty field, so filters can still be added", () => {
    expect(outline(done).map((o) => o.split(":")[0])).toEqual(["keep", "recent", "sets", "filters", "commands"]);
  });

  it("offers nothing to keep while searching, or once other words are typed", () => {
    expect(section("keep", { ...done, searching: true })).toBeUndefined();
    expect(section("keep", { ...done, text: "other" })).toBeUndefined();
  });
});

describe("naming a new set", () => {
  it("offers only the name", () => {
    expect(outline({ sets: sets({ asking: true }) })).toEqual(["name: name-hint"]);
    expect(outline({ text: "Moods", sets: sets({ asking: true }) })).toEqual(["name: name-ok"]);
    expect(first({ sets: sets({ asking: true }) })).toBe("name-hint");
  });
});

describe("set rows in full", () => {
  const many = Array.from({ length: 6 }, (_, i) => site(`p${i}`, `Page ${i}`, `page.example/${i}`));
  const five = Array.from({ length: 5 }, (_, i) => set(`x${i}`, `Board ${i}`));
  const found = [notion.address];
  const after = (over: Partial<ListInput> = {}): Partial<ListInput> => ({ active: true, sets: sets({ results: found }), ...over });

  it("says what each one is", () => {
    expect(section("sets", { text: "foli", sets: sets() })).toEqual({ key: "sets", heading: "Sets", rows: [{ kind: "set", value: "set-s2", set: folio }] });
    expect(section("sets", { sets: sets({ list: [folio] }) })).toEqual({ key: "sets", heading: "Sets", chips: true, rows: [{ kind: "set", value: "set-s2", set: folio, chip: true }] });
    expect(section("into", { text: "notion.so", sets: sets({ list: [folio] }) })!.rows).toEqual([{ kind: "into", value: "into-s2", set: folio, links: ["notion.so"], saved: notion }]);
    expect(section("try", { sets: filling() })).toMatchObject({ heading: "Try", chips: true, rows: [{ kind: "try", value: "try-0", q: "dark minimalist saas landing" }, {}, {}] });
    expect(section("name", { text: "Moods", sets: sets({ asking: true }) })!.rows).toEqual([{ kind: "name", value: "name-ok", name: "Moods" }]);
    expect(section("addto", { text: "pricing", sets: filling() })!.heading).toBe("Add to Atlas");
  });

  it("names a new set after the words, else the filters, else plainly", () => {
    const name = (over: Partial<ListInput>) => section("keep", after(over))!.rows.map((r) => (r.kind === "keep" ? r.name : ""))[0];
    expect(name({ filter: { type: "docs" } })).toBe("Docs");
    expect(name({})).toBe("New set");
    expect(section("keep", after())!.heading).toBe("Keep this result");
  });

  it("offers nothing to keep when the search found nothing", () => {
    expect(section("keep", after({ sets: sets() }))).toBeUndefined();
  });

  it("lists at most three other sets and five pages", () => {
    const boards = sets({ list: five, results: found });
    expect(values("keep", after({ sets: boards }))).toHaveLength(4);
    expect(values("into", { text: "new.example/x", sets: boards })).toHaveLength(3);
    expect(values("sets", { text: "board", sets: boards })).toHaveLength(3);
    expect(values("addto", { text: "page", jump: many, sets: filling() })).toHaveLength(5);
  });

  it("waits for a second letter before matching pages and sets", () => {
    expect(section("addto", { text: "p", jump: many, sets: filling() })).toBeUndefined();
    expect(section("sets", { text: "f", sets: sets() })).toBeUndefined();
  });

  it("takes a suggestion's or a page's row for Enter once something is typed or a name is asked", () => {
    expect(first({ text: "pricing", sets: filling() })).toBe("addto-b");
    expect(first({ sets: filling({ asking: true }) })).toBe("name-hint");
    expect(first({ text: "@nothing-like-it" })).toBe("");
  });

  it("puts a saved page before a font that only looks like it, while filling a set too", () => {
    expect(outline({ text: "notion", sets: filling() })).toEqual(["addto: addto-c", "search: search", "suggest: sug-0"]);
  });
});
