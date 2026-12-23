# Design decisions — Design Extractor UI

**Status: draft, 9 Oct 2026; capture details (section 6) added 10 Oct 2026.** Written from three days of prototyping in `/prototype`. Items marked *decided* are things you said. Items marked *as prototyped* are what the prototype does today and you have not yet confirmed or rejected. The port into the product is built on 25 Oct 2026; see `UI-PORT.md` for what was built and what was not.

This document is meant to become the input for the implementation plan. It is not that plan.

## 1. What worked

- **Prototyping on real captures.** 45 real sites and 3 real failures exposed things a plan would have missed: 6 block pages that look like normal captures, an empty title, a 144-character title, and transparent page backgrounds on 14 of 45 sites.
- **The canvas as the main surface.** You asked for it after seeing the grid, and kept it.
- **The React rebuild's motion.** Your words: "the canvas is way more fast."
- **"Visit, then read"** as the generating experience, chosen over three alternatives after seeing them side by side.
- **The eyedropper** as the way colours are shown, chosen over four alternatives.
- **Recording the screen frame by frame.** It found two flashes in the details panel that no timing number showed: the canvas blank for one frame, and an empty picture box.

## 2. What felt wrong

- **The first colour reveal** (dots flying into a thin strip under the card). Rejected.
- **Grouping by default.** "We shouldn't group the sites initially."
- **Dragging cards, and the similarity map.** Both removed at your request.
- **Search results gathering in front of the camera** while overlapping other cards. Replaced by a results group the camera travels to.
- **Image quality on the canvas.** "The images don't have quality." A fix is in the prototype; you have not yet confirmed it.
- **A large gap between the image and the title** during capture. Fixed.
- **Animating the details open.** The card's picture flying into the panel, and the View Transitions API, were both rejected: "we need to make this feel instant."
- **The picture growing into the full page.** Rejected in favour of a short zoom.
- **Waiting 240 ms before the details opened** (to leave room for a double-click). Removed.
- **Flashes when the details opened and closed.** Found and fixed in the prototype; see section 6.

## 3. Chosen direction

*Decided:*

- **Style:** Quiet. The "instrument" theme (monospace readouts, dither) is dropped.
- **Surface:** an infinite canvas. Cards cannot be dragged. Nothing overlaps; a card finds its place and its neighbours move aside.
- **Arrangement:** one ungrouped field by default. Grouping by page type is a toggle. No arrangement by similarity.
- **Adding and search share one dock** at the bottom centre (variant C). It opens instantly by `/`, Ctrl+K or a click. A link typed in the bar lands in the centre of the view; a link pasted or dropped lands at the pointer. Site links, images, videos and direct media links (images, videos and direct media links are v2 in the product).
- **Search:** there is no separate search field. Matches and filters flow into a masonry results group, and the camera flies to it; clearing sends the cards home and restores the camera.
- **Bar material:** Solid, Frost or Glass, a user option.
- **Generating:** "Visit, then read", with the eyedropper for colours.
- **Components:** shadcn and ReUI.
- **Platform:** browser only.

*As prototyped:*

- **Renderer:** GPU only, drawn with PixiJS. The DOM renderer was removed in the port. wgpu was considered and set aside: in a browser it makes the same WebGPU calls as PixiJS would, so it adds a Rust toolchain without adding speed.
- **Images and videos are first-class cards,** not attachments to a site.

## 4. Tokens

All grays are true neutrals (red = green = blue). You judge extracted palettes in this tool, so the interface must never tint them.

### Colour

| Role | Value |
|---|---|
| Background | `#1b1b1b` |
| Surface (cards, popovers) | `#232323` |
| Raised (hover, secondary) | `#2c2c2c` |
| Border | `#353535` |
| Input border | `#3d3d3d` |
| Text | `#ebebeb` |
| Text, secondary | `#a6a6a6` |
| Text, faint | `#747474` |
| Accent (focus ring and selection only) | `#7aa2e0` |

Two rules follow from the neutrality:

- **Status has no hue.** Failed and blocked are carried by a hatch pattern and by words, never by red or amber.
- **The only colour on screen comes from captured content.**

### Typography

- **Family:** Geist for everything. No monospace, except hex values in the detail panel. *Decided 10 Oct:* this holds in "Send to AI" too; the brief and the command there are in Geist.
- **Sizes:** 11 (flags), 12 (captions, secondary), 13 (card titles, body), 15 (group labels), 16 (panel title), 20 (empty-state heading).
- **Weights:** 400 body, 500 titles, 600 headings and the wordmark.
- **Numbers:** tabular figures wherever digits change or align.

### Layout

- **Card:** 240 px wide. Image cropped from the top, at most 1.7 times as tall as wide. 46 px for title and address, one line each.
- **Spacing:** 22 px between cards; 130 px between groups horizontally and 120 px vertically.
- **Radius:** 8 px on cards and images.
- **Edges:** a 1 px light hairline around every image, so near-black and near-white screenshots both keep an edge.
- **Detail panel:** 520 px, on the right; the canvas narrows rather than being covered. *Decided 10 Oct* (it was 420 px).

### Motion

- **Cards:** a spring, slightly under-damped, interruptible at any moment.
- **Camera:** momentum after a pan is released; zoom eased and anchored to the pointer; flights that any input cancels.
- **Columns are sticky.** A card that grows pushes only the cards below it. A new card takes the place of the card nearest the pointer.
- **Details panel** (*decided 10 Oct*): it appears with a 60 ms settle (content from 50% opacity, moving 4 px; the panel itself is there from the first frame). The full page arrives with a 140 ms zoom (fade in from 97.5% of its size). Closing, going back and stepping between captures have no motion. Both use the curve `cubic-bezier(0.32, 0.72, 0, 1)`.
- **Reduced motion:** all of the above is skipped and the end state is shown.

## 5. Rules for each state

*All as prototyped unless noted.*

- **Empty canvas.** A short invitation in the middle: paste a link, an image or a video anywhere. No illustration.
- **Capturing a site.** The card appears where the pointer is. The page loads and scrolls inside it, the card grows to its final height, then a pass down the image drops a labelled sample where each colour sits, followed by fonts and tags. One caption line carries real numbers. Nothing waits on an animation.
- **Reading an image or video.** No "visit". The picture appears, then the same colour pass. A video is sampled at five points.
- **Failed.** Fast, in place, with the reason in plain words. Nothing is saved. "Try again" and "Remove" are in the detail panel.
- **Blocked.** The block page is kept as the capture, flagged "Blocked", with the reason. It gets no tags.
- **Partial.** Flagged "Partial". The detail panel lists the gaps in plain words under the title (*decided 10 Oct*; the list of capture steps was dropped).
- **Search, slow.** The canvas stays usable. After 2.5 seconds a note explains that the first search loads the language model.
- **Search, no results.** A note under the search field says so and offers example searches. The canvas does not change.
- **One item / hundreds of items.** The same layout. Past roughly 120 cards the canvas starts with small images and swaps in larger ones by zoom.

## 6. Capture details

*Decided 10 Oct 2026 unless marked as prototyped. In the prototype this is "Details B" (`?panel=stacked`); today's 420 px drawer is kept as "A" for comparison.*

### Shape

- **A 520 px panel on the right.** The page's picture sits on top and stays put (at most 38% of the window's height, scrolling inside its box). One column of values scrolls under it, every label on one edge and every value on the next.
- **Opening is instant.** One click selects the card and shows the details in the same moment. A double-click still zooms the camera to the card.
- **Full page.** "View full page" (a chip on the picture, a click on the picture, or Space) lays the whole screenshot over the canvas, beside the values, which do not move. It opens where the small picture was scrolled to. Escape returns to the canvas; Escape again closes the details.
- **Keys.** Left and right arrows step through captures, Space toggles the full page, Escape goes back one level.
- **Pointing at a palette colour** marks where it was found on the picture and scrolls the picture there.
- Two other layouts were tried and dropped: the same at 420 px with every value the record holds, and a 640 px panel with the page as a tall strip beside the values.

### What is shown, and what is not

"Every thing should fight for being there."

- **Kept:** title, address, state ("Partial" or "Blocked", the same words as the card) and date; the capture's gaps in plain words; the palette with shares, each value copied on a click, and "Copy all"; the page's CSS colours only when they are a real colour; heading and body fonts with weights, and the heading size as a multiple of the body; page height and content width; tags (a tag is a search).
- **Dropped:** elements, nesting depth and counts of links and controls; the generated description; the list of capture steps and the duration; an "Aa" drawing of the type scale; notes that explain the prototype.
- **"Capture again"** sits on the date line. **"Send to AI"** sits in the panel's top row, left of the arrows.
- **Secondary text is `#a6a6a6`,** never the faint gray, which is 3.7:1 on the background (see section 8).

### Send to AI

One dialog, two columns.

- **Send it yourself.** One text, shown exactly as it will be copied: a brief of the capture (palette with shares, fonts, page size, tags, gaps), with design tokens inside it as CSS variables or a Tailwind theme, or without. It asks either to build in this style or to discuss the design. Beside it: copy the screenshot (the top of the page, as a picture), and download everything as a zip (a style guide, the tokens, the brief, the record and the full screenshot).
- **Let the agent fetch it.** An MCP server lets an AI agent list captures, search them by style words, read one capture's design and look at its screenshot. The dialog gives the command that connects it and the sentence that names this capture.
- **Colour roles are guesses** (background is the largest colour, text is what the page's CSS declares, accent is the most vivid) and every output says so.
- *As prototyped:* the four MCP tools, the wording of the brief, and what the zip holds. You have not yet tried the server from an agent.

### Flashes found and fixed in the prototype

- **The canvas went blank for one frame** whenever the details opened or closed, because resizing a WebGL canvas clears it and the renderer only drew again a frame later. The prototype works around it from outside the renderer; the renderer should draw in the same frame as it resizes.
- **The panel's picture box was empty for its first frames.** The prototype keeps a small decoded copy of every capture's picture ready; in the product the panel should be handed the picture the canvas already holds.

## 7. What the product must provide for this design

The prototype faked each of these. Status after the port (25 Oct 2026; details in `UI-PORT.md`):

1. **A palette from the screenshot's pixels, with a position per colour.** *Done* (server).
2. **A page type per capture.** *Done, but weak:* 30 of 45 against the prototype's hand tags.
3. **Persisted failures, and "blocked" and "partial" statuses with reasons.** *Done.*
4. **Progress events per capture step,** with live frames for the "visit". *Done.*
5. **Screenshots in several sizes, captured at double resolution.** *Done;* the 120 and 240 px sizes are made when a capture is saved, the larger ones on first request, and all are kept.
6. **Endpoints to list captures and fetch one.** *Done.*
7. **Captures that are not sites.** *Not done* (v2).
8. **An MCP server over stored captures** (list, search, one capture's design, its screenshot). *Done;* not yet tried from a real agent.
9. **The capture's picture available to the details panel at once,** from what the canvas already holds, so the panel never opens empty. *Partly:* the panel shows the small picture the browser has cached, then the full screenshot; it is not handed the canvas's own texture.
10. **"Capture again"** for a stored capture. *Done:* it adds a second capture, since captures are immutable (open decision in `UI-PORT.md`).

## 8. Still open

- **Image quality:** does the prototype's fix look right to you, or is double-resolution capture needed first?
- **Fluidity at scale:** is DOM enough at the "520 items" state?
- **Local model (Gemma):** proposed for page type and tags, run in batch. See section 9; not yet tried.
- **Search quality:** an image embedding of the screenshot was proposed as the largest gain. Tried on 10 Oct; see section 10.
- **Card details:** should a finished card keep a thin palette strip? Today it does not.
- **Persistence of added images and videos,** and whether they can be searched.
- **The faint gray (`#747474`)** is 3.7:1 on the background, below what small text needs. The new details panel does not use it for text; the token and its other uses are unchanged. Raise it (about `#8f8f8f` passes), or keep it for decoration only?
- **"Remove" on a failed capture** deletes it at once, with no undo.
- **The zoom control and the search bar jump** when the details open and the canvas narrows. Should they move smoothly, or stay where they are?
- **Send to AI:** is the text, the screenshot and the zip what "as a base" means, or should it send straight to a specific tool? Are the four MCP tools the right ones?

## 9. Ideas under consideration (10 Oct 2026)

None of these is built, in the prototype or the product. Only the first carries a reaction from you; the rest are proposals.

### Organising

- **Sets.** A named group of captures that you own. Designed in a prototype on 23 Dec 2026; see section 11.
- **Bookmarks import.** Drop a browser's exported bookmarks file on the canvas. Each folder becomes a set. A review step comes before any capture: pick folders, see the count, then the queue runs in the background. Links already captured are skipped; failed and blocked ones are kept for retry. The tool is browser-only, so it reads an exported file, never the browser's bookmarks directly.
- **Bookmarks export.** A set written back as a bookmarks file.

### Finding

- **Find by colour or font.** In the details, a click on a palette colour or a font shows the other captures that share it. Matches flow into the results group.
- **Search by the screenshot itself.** An image embedding per capture, so a query matches what the page looks like. It also gives "more like this". Tried; see section 10.
- **Exact matching beside it.** Site name, address, font names and visible text matched as words, because embeddings miss names such as "Stripe" or "Inter".
- **Compare two captures.** Palette, fonts and screenshot side by side.

### Metadata

- **A local vision model (Gemma)** as an optional step after capture, run in batch and never at search time. Intended for page type and tags chosen from a closed list. Everything must work without it, because the tool may run on weaker machines. On an 8 GB graphics card the 4B model fits; the 12B does not fit beside a browser. Not yet tried.
- **A real palette from the screenshot's pixels, every font on the page, and a page type.** These feed the filters and "find by colour or font". Already listed in section 7.

### Small gaps

- **Pasting a link that is already captured** should go to the existing card and offer "Capture again", not capture it twice.
- **Cards cannot take keyboard focus** on the GPU canvas.

## 10. Search trial (10 Oct 2026)

Script: `node embed-trial.mjs`, run inside `prototype/trial`. Results page: `prototype/trial/out/search-trial.html`.

**What was compared,** on the 45 captures, with 17 queries and 5 "more like this" seeds:

| Method | What it embeds |
|---|---|
| Today | The synthesized description, with MiniLM |
| CLIP, top of the page | The first screen of the screenshot |
| SigLIP, top of the page | The same, with a newer model |
| SigLIP, whole page | Up to six squares down the page; the best one counts |

**What it showed.** This is my reading of the results; you have not judged them yet.

- **Today's search is close to random on these queries.** "Dark minimalist saas landing" returns two block pages, example.com and danluu.com.
- **The screenshot finds looks.** The same query returns Raycast, Framer, Vercel, Linear and Tailwind with SigLIP. "3D scene" puts bruno-simon.com first with both image models. "Documentation with a sidebar" puts docs.stripe.com first, with MDN and Tailwind in the top five.
- **It does not find everything.** "Light page with lots of white space" returns dark pages. "Editorial layout with serif typography" and "purple" are poor with every method. Typography and colour need their own data (fonts, palette), not an embedding.
- **CLIP and SigLIP are about level** on a set this small. Neither is clearly ahead.
- **Searching the whole page was not better** than the first screen, and was noisier.
- **"More like this" is plausible:** Linear returns GitHub, Framer, Notion, Raycast and Vercel; danluu.com returns Hacker News and Craigslist.
- **Block pages match real queries.** They should be left out of search unless asked for.

**Cost,** on the processor alone, with unquantized models: CLIP about 40 ms per image, SigLIP about 170 ms. Each model took 25 to 40 seconds to load the first time, download included.

**Limits of the trial.** 45 captures is a small set, and there are no agreed correct answers, so "better" here is a judgment by eye.

**Found on the way:** the repo's installed `@xenova/transformers` cannot load on this machine, because its copy of `sharp` (0.32.6) has no Windows build. The trial uses its own install in `prototype/trial`. The product's AI adapter would fail the same way.

## 11. Sets (23 Dec 2026)

Prototype: `prototype/sets` (throwaway, not committed), one version since round 18. Run `bun prototype/sets/run.mjs`. It runs on a copy of the main checkout's bar (chips, autocomplete) and server. Built in the product on 23 Dec 2026 (branch `feat/sets`); what differs is listed at the end of this section.

*Decided:*

- **A capture can be in several sets.**
- **A "Sets" button in the top right bar opens a menu** as wide as that bar, with each set's pages. Picking a set gathers its captures.
- **Sets are part of the normal search and add flow,** not a separate screen or mode. Adding to a set is finding something the usual way, then adding it.
- **While a set is open, search still looks everywhere.** The open set is where things are added, not a limit on the search.
- **Adding, both ways together:** from the list in the bar, and by clicking found cards that then move up into the set.
- **Creating a set from the menu uses the bar,** not a dialog: "New set" asks for a name in the field.
- **One button shape on a card:** a bar along the bottom of the picture, for add, added and remove. Its menu shows the sets as a grid of covers.
- **The set stays chosen after adding from the canvas,** as it does after a search: "Adding to" in the bar, and the next card adds in one press.
- **A set is archived, not deleted,** as the first step. Delete stays, on archived sets. An archived set still shows its pages.
- **No areas view.** The menu and gathering cover it, and it showed a capture in two sets only once.
- Rejected: sets as permanent areas, a list at the top left, sets as stacked cards, separate creation screens (dialog on canvas picking, side tray, select-then-name), and search limited to the open set.

*As prototyped (not confirmed):*

- **In the bar.** An open set is a chip, "Adding to <name>"; Backspace or × leaves. Typing lists saved pages with Add or Added. Pasting a link captures it into the set, or, outside a set, offers "Capture into". After a search outside a set, "Keep" offers "Save as a new set" or "Add to".
- **On the canvas.** Searching inside a set keeps the set on top, with "Not in the set" below; a click adds. "Add all" takes every match.
- **Adding from a card.** A soft shade at the foot of the picture, a white "Add" pill at the right; "Added" is dark and quiet, "Remove" replaces it when the pointer is on the button, but not right after adding, until the pointer has left. Once a set is chosen its name, or a chevron on a small card, sits at the left to choose another. The button and ring move with the card, frame by frame. `S`, the details panel and the selection bar open the same grid of covers where you clicked.
- **Suggestions.** With a set chosen, the empty bar offers up to three saved pages with a reason, and says it: a page from a site already in the set, or of the kind the set is about (from its name, or most of its members). Nothing when there is no reason. Above them: "Find more to add" (page types, counted over what is not in the set) and "Try" searches. Other sets and canvas commands are hidden meanwhile, and `Enter` on the empty field adds nothing.
- **After naming a new, empty set you stay on the canvas,** with it chosen ("Adding to …"), so every card offers Add. It opens only when asked. A set made from search results or selected cards opens, since it has pages.
- **Creating a set.** Three ways: "New set" in the Sets menu (the field asks for a name, cards already selected start it); typing a new name in the bar; "Save as a new set" from search results (the name comes from the search and is selected for renaming). The add menu can also make one. A new empty set shows a placeholder that says how to fill it.
- **Removing a capture.** × on the card in an open set, × in the details, or untick in the add menu.
- **Renaming and archiving.** The ⋯ on a set in the Sets menu. Both deletion and archiving offer Undo.
- **A set holds the page's address,** not one capture, so "Capture again" keeps the page in its sets.
- **Components:** shadcn and ReUI, with the app's scroll bar. "Send to AI" was restyled to match (prototype only).

*Trying (agreed to try, not decided):*

- **Page types are automatic sets.** The Sets menu has a switch between "My sets" and "Page types"; picking one gathers it like a set. They cannot be edited; "Save as set" makes an editable copy. An open one keeps its title on the canvas like any set, with "Automatic" and "Save as set" beside it. The group-by-type button and command are gone in the prototype.

*Open:*

- A capture pasted into a set has not been run.
- The Sets menu with many sets: about four fit a 650 px tall window.
- Bookmarks import (each folder a set) is not explored.
- Automatic sets (below): does it replace grouping by page type, decided in section 3? Seeing all groups side by side would be lost.

*Built, and where it differs from the prototype:*

- Sets are stored in the library's database, not the browser. There are no starting example sets.
- On an empty field with a set chosen, Enter does nothing. In the prototype it ran the first filter in the list.
- After a search by filters alone, "Keep" is added to the usual list, so more filters can still be chosen. With words still typed, only "Keep" is offered, as prototyped. Enter then takes the first Keep row.
- Counts include only pages that have a saved capture.
- Section search, autocomplete and the chips work as before, inside and outside a set.
- Still open: cards cannot take keyboard focus, a retried failure does not rejoin its set, and a change made in another tab shows when this one is focused again.
