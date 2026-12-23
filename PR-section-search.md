# Search page sections and read fonts and colours from the visible text

## Why
Searches returned whole sites, which then had to be scrolled for the one part wanted. Some extracted values were also wrong: colours and fonts came from `<body>` and `<h1>`, and content width from a full-width `<main>`.

## What changes
- Fonts, colours, heading size and text width are read from the visible text.
- Pages are cut into sections at capture; hero and footer are tagged by position.
- A search shows the matching section on a site's card, and the panel opens at it.
- `GET /api/sections`, `GET /api/captures/:id/sections/:n`, and MCP `search_sections` / `get_section`.
- An unchanged page is saved again when it can now be read more fully.

## To know
- Old captures get the new values and sections only when captured again.
- The cut-off for "this section answers the search" was measured on about 100 sections of 12 sites. It is rough.
- The new search description did not improve `eval/real-queries.json`: 16 of 30 before, 15 after.

## Checked
`bun test` (286 pass) and both type checks on this commit alone; search and panel tried in the running app; 12 real sites captured again.
