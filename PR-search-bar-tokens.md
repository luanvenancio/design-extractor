# Search bar: chips with autocomplete, hex colours, one set of interaction rules

Colour and font search already worked through the words typed, but the bar never said so.

## What changes

- Colours, `#hex`, page types, statuses, fonts and saved captures (`@`) are suggested as you type and become chips that combine.
- New `GET /api/facets` lists the library's fonts and colours.
- A hex matches within delta-E 30 (was 18, where `#3b82f6` found nothing).
- Keys: `←` moves onto the chips, `Esc` clears text before closing, `Ctrl+K` also closes, `Home`/`End` move the cursor, `Tab` takes a suggestion.
- Remove buttons are 24 px with a tooltip; clearing recent searches can be undone.
- Motion: the list rises out of the field on a click, keys are instant, the no-match message is part of the panel, and a comet circles the bar when a search takes over 400 ms.

## Not included

- Attaching images: there is no endpoint to store or compare them.
- Sets as a chip: Sets has no backend yet.
- The same interaction rules for the details panel and Send to AI.

## Checked

On a checkout of `master` plus these commits: web and lab type checks, web build, 69 search and HTTP tests. The server type check reports no errors that `master` does not already have there.

The browser checks (bar states, keys, motion, search and add) ran on a working copy that also held other uncommitted work, not on this exact tree.

## Second commit

`web/lab/` holds throwaway pages (every bar state, the three options, the searching lights) and their check scripts. It is not part of the build. Drop that commit, or delete the folder, to leave it out.

## After merging

Run `bun run --cwd web build` and restart the server.
