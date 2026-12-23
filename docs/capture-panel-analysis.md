# Capture details panel: analysis and options

23 Dec 2026. Analysis only: nothing in `web/src` or `src` was changed.
Compare the options with `node web/lab/panel/run.mjs` (from the repo root).

## Findings that matter more than layout

1. **The AI never sees the whole page.** "Copy screenshot" and MCP `get_screenshot` send the card picture, which is the top of the page at most 1.7 × its width. On linear.app that is about the first quarter. Only "Download all" has the full page. The feel of the whole page is what you said makes you reuse a site.
2. **Your note never reaches the AI.** It is searchable, but the brief, `DESIGN.md`, `capture.json` and every MCP answer leave it out. It is the one field that says why the site matters.
3. **Tags are always empty.** The only automatic tagger was retired and its output is ignored. New captures get none unless the optional Gemma step is run.
4. **Two "background" colours.** linear.app shows palette `#090a0c` and CSS background `#0f1011`, stacked in the same section.
5. **Old captures show values the brief already distrusts.** The panel prints CSS background and text for captures without `bodySize`; `capture-brief.ts` drops them as too often wrong. All 12 captures in `data/` are that old reading.
6. **Sections only show after a search.** Since commit 8087648 the panel opens at the section that answered a search, outlined. Opened any other way it shows none of them, and the detail answer still does not carry the list.
7. **To check:** linear.app's body font reads as weight 590 at 18 px. That looks wrong for body text. I did not investigate it.

## Inventory

| Saved | Where | In the panel? | Used elsewhere |
| --- | --- | --- | --- |
| url / url_raw | captures | url yes; url_raw no | search; url_raw for capture again and retry |
| captured_at | captures | yes | canvas order, history, brief |
| status, degraded_reasons | captures | yes | card flag, filter, brief "what is missing" |
| http_status | captures | only inside a gap sentence | no |
| duration_ms | captures, failures | no | no |
| content_hash | captures | only as "Nothing changed since" | version rule |
| screenshot + size + scale | blob | yes | canvas, search by look, AI (cropped) |
| page snapshot (dom_asset) | blob | no | reprocessing |
| video_asset, regions_json | captures | no | never filled |
| title | signals | yes | card, search, brief |
| seoDescription | signals | no | search words, text embedding, page type |
| pageType | signals | no | canvas groups, bar filter |
| headingFont, bodyFont (+ weight) | signals | yes | search, suggestions, brief, tokens |
| headingSize, bodySize (px) | signals | no (only the ratio) | brief uses the ratio only |
| typographyRatio | signals | "Heading size 2.44× body" | brief, tokens |
| pageHeight, mainContentWidth | signals | yes | history diff, brief |
| dominantColors (page background, text) | signals | "CSS background / text" | brief, tokens |
| sectionCount | signals | no | version rule |
| nodeCount, interactiveElements, domDepth | signals | no | page type, block-page check; domDepth unused |
| palette hex + share + position | color_palette | yes | colour search, brief, history |
| palette light/dark bucket, mean luminance | color_palette | no | bucket: search; luminance: unused |
| design_description | enrichment | no | text embedding, keyword index |
| page_text | enrichment | no | keyword search |
| sections (top, height, text, hero/footer, vectors) | enrichment | only the one that answered a search | canvas cards, search, MCP |
| visual_tags | enrichment | shown if any: none | keyword index |
| text / visual embeddings | enrichment | "More like this" | search, version rule |
| note | annotations | yes | keyword search. **Not sent to AI** |
| menu links | site_links | "More pages of this site" | no |
| seen redirect addresses | seen_addresses | no | hides already-captured links |
| failure: type, cause, attempts, when | capture_failures | type and when; cause as a sentence; attempts no | card |

## Matrix: every piece of information and action

"Elsewhere" is our app: C canvas, S search bar, AI Send to AI, M MCP.

| Item | Elsewhere | Comparable products | Verdict and reason |
| --- | --- | --- | --- |
| Screenshot, full page | C, AI, M (top only) | Mobbin, SiteInspire: the picture is the page | **Keep, central.** Give it more height; send the whole page to AI |
| Colour positions / hover marks | none | none seen | **Behind a step** (already is, in full view). Good for judging the extraction |
| Title | C, S, AI, M | all | Keep |
| Address (link) | C, S, AI, M | SiteInspire: domain + title link out; mymind: source link top right | **Show differently:** short, without `https://` |
| Captured date | history | SiteInspire: published date | Show differently: on the address line |
| Page type | C groups, S filter | Mobbin and SiteInspire show categories as links | **Add** to the address line; it is saved and hidden |
| Partial / Blocked + gaps | C, S, AI, M | none seen | Show differently: one line, the rest behind it. Blocked stays loud |
| "Nothing changed since" | history | none seen | Behind the same line |
| Note | S | mymind: notes in the card, searchable | **Keep, higher.** Send it to AI and MCP |
| Palette strip | S, AI, M | Refero: named swatches with a use sentence | Keep the strip |
| Palette list with % | AI, M | Refero: list with Copy; dembrandt: curated + all | **Behind a step:** hover the strip for hex and share |
| Copy all colours | AI (tokens) | Refero: Copy.md, token tabs | **Remove.** Send to AI does it better |
| CSS background / text | AI, M | Refero, dembrandt: semantic roles | Show differently: two labelled swatches under the strip, new reading only |
| Heading and body font, weight | S, AI, M | Refero: font block with sizes | Keep, **add the px sizes** |
| Heading size ratio | AI, M | Refero: type scale (1.2 from 20 px) | **Remove from the panel**; "44 px / 18 px" says more. Stays in tokens |
| Page height, content width | AI, M | Refero: layout section | Show differently: one line |
| Tags | S, AI, M | Mobbin, SiteInspire, mymind: central to finding | **Keep the field, needs a producer** (decision below) |
| Description (site's own) | S | Refero: one-line tagline + summary | **Behind a step.** Helps recall, is marketing text |
| Sections | C, S, M | Refero: component and section recipes | **Add the whole list**, not only the searched one. It answers "how did it solve this case" |
| More like this | C, S | Mobbin, Refero, SiteInspire: a grid below; mymind: Same Vibe | Keep, one button |
| Send to AI | M | Refero: export tabs + connect to AI | Keep in the top row |
| Visit site | address | SiteInspire: title links out | Keep |
| Previous / next, position | C | — | Keep |
| View full page | — | — | Keep; one way in is enough besides the click on the picture |
| Capture again | failures: retry | — | **Behind "…"**, but offered in place on an old reading |
| Delete | — | — | **Behind "…"**. Rare and permanent |
| Pages of this site | C badge | Mobbin: flows, separate pages | Behind a step, with the counts visible |
| History, compare | C pill | none seen | Behind a step, count visible. Nothing for single versions |
| Failure: reason, retry, remove | C card | — | Keep as it is |
| Failure error code | — | — | Behind a step |
| Duration, node counts, hashes, embeddings | — | dembrandt/Wallace show code metrics | **Do not add.** For the machine, not for finding inspiration |

Send to AI dialog:

| Item | Verdict |
| --- | --- |
| Build / Discuss, CSS / Tailwind / none | Keep. Two choices, both change the text |
| Text preview | Keep, it is exactly what is copied |
| Copy text, Copy screenshot, Download all | Keep; screenshot should offer the whole page |
| MCP steps | Show differently: "connect once" behind a step after the first time |
| MCP tool list | Behind a step, and it is out of date: 4 of 6 tools listed (sections missing) |

History: thumbnails, date, change lines and compare are good. 14 versions that each say "Nothing changed" (notion.com, saved before the version rule) are noise; group identical runs.

## Against Lightspark, "Limit the number of details"

Geoff Teehan's essay is not a checklist. Its argument: every control, state and exception must be designed and understood; complexity has to earn its way in; the few most used things get a fixed, easy place; minimalism is not the aim, care for what remains is. ([source](https://design.lightspark.com/limit-the-number-of-details))

| Principle | Today's panel |
| --- | --- |
| Every detail costs attention | A complete capture puts about 30 values and 10 actions in one column |
| Complexity earns its place | Fails: ratio, both background colours, percentages for 8 colours, Copy all, Delete beside Capture again |
| Care about what remains | Fails in the weak fields: tags empty, old fonts wrong, sections missing |
| Most used things in a fixed place | Passes: picture, Send to AI, arrows. Fails: the note sits under three rows of actions |
| Removal has an enemy | Nothing here is deleted from storage; it moves behind a step |

## The options

| | What | Good | Cost |
| --- | --- | --- | --- |
| Today | The real panel | Everything visible | Long, picture cut to 38% of the height |
| A · Tidy | Same order, one line per field, folds for the rest | Smallest change, all four jobs still work | Picture only slightly taller |
| B · Picture first + strip | Picture fills the panel and stays when fonts, history and pages are opened; sections are a strip in the full-page view | Best for feel and for flipping through | Fonts are one click away |
| C · Sections | The strip inside the panel, left of the picture | Parts visible without opening anything | Narrower picture; old captures have no sections |

My recommendation is still **B**.

Second round, all options: eight equal swatches with their hex (no list, no percentages, no separate CSS background and text), fonts and page shape in one row of three, "Full page" on the picture, a section opened from search stays outlined, and unchanged captures are folded out of History.

Lab limits: A, B and C are sketches. Capture again and Delete send nothing, the note has no save error handling, the narrow-window layout and the open animations are only in Today.

## Third round: A2, three ways to show sections

The options above are superseded. The lab now has Today and: 1 sections beside the screenshot, 2 sections over it, 3 sections on demand.

| Datum | Rule now | Why |
| --- | --- | --- |
| Sections | Only with 3 or more on a page over 1.5 screens; named from their first words, unnamed ones show the picture only | One part is nothing to navigate; "Part 4" says nothing |
| Versions | Open only when one looks different (2+ colours, a font, or 10% of the height); else one line | Same-looking captures are noise |
| Colours | Those with 1% of the page or more, six at most, hex under each | Sub-1% colours are edges and icons |
| Fonts | One line when headings and body share a family; weight in the tooltip | Said twice otherwise |
| Page height, content width | Removed from the panel, still in Send to AI | The screenshot and sections show length; width matters only when building |
| Page type | Removed from the panel, still a filter | Guessed by rules, often wrong |
| Other pages of the site | Saved ones as pictures; capturing more is in the menu | Looking is frequent, capturing more is not |
| Site description, tags | Not shown | Marketing text; tags are always empty |

## Fourth round: sections on demand, refined

Chosen: variant 3. The lab now has Today and New. New is built from five parts used everywhere: three text sizes, a labelled block with no rules between blocks, one thumbnail (sections, versions, saved pages), one notice (what is off, what it means, what to do) and one in-place "copied". "Open site" is now the address itself, so there are two buttons.

## Research notes

- [Refero style page](https://styles.refero.design/style/bbfbe753-a417-43ec-9af7-ef6c08a5140d) and [data model](https://doc.refero.design/mcp/data-model): export tabs, swatches with usage, type scale, do and don't, "more like this".
- [Mobbin screen](https://mobbin.com/explore/screens/cf7dbb35-52b4-4ea2-bcc5-c99a80bb865b): Save, Copy, picture, tags. Logged-out view only. No colours or fonts.
- [SiteInspire entry](https://www.siteinspire.com/website/13708-art-mail-club): title, date, categories, two screenshots, similar sites. No colours or fonts.
- mymind: [source link](https://mymind.helpscoutdocs.com/article/64-viewing-the-original-source-link), [tags](https://mymind.helpscoutdocs.com/article/51-how-to-use-tagging-in-mymind). Its full detail view is not documented.
- Token tools: [dembrandt](https://github.com/dembrandt/dembrandt) groups colours by role and exports; [Project Wallace](https://www.projectwallace.com/analyze-css) reports CSS code metrics. CSS Stats could not be read.

## Decisions for you

1. Which layout: A, B or C?
2. Should the AI get the whole page and your note? (I would fix both, whatever the layout.)
3. Tags: run Gemma as a producer, let you type your own, or drop the section?
4. Re-capture `data/`? Every capture there has the old fonts and colours and no sections.
