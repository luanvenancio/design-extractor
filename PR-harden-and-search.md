# Capture several pages of a site, harden the library and search page text

## Several pages per site
- Cards say which site they are on and how many pages it has; subdomains count as one site
- Menu links of each captured page are kept, and more pages of a site can be added from the details panel

## Reliability
- Blobs and card pictures are written whole; a cut-off file is replaced
- One server per library folder; writes wait up to 5 s on a locked database
- The server listens on 127.0.0.1 unless `HOST` says otherwise (Compose publishes there too)
- Retries wait 5 s and 15 s when the network itself is down
- New `bun run backup <empty folder>`

## Search and speed
- The page's visible text is indexed, and search columns are weighted
- Vectors are kept in memory; models load when the server starts
- Scrolling stops at the bottom of a page
- New `bun eval/real.ts <copy of a library>` with 30 queries

## Behaviour changes
- CLIP tags are removed (29 of 30 tagged pages said "dark theme"); stored ones are ignored
- The search index is rebuilt the first time a library is opened
- Captures made before this are not found by their text until captured again
- README rewritten

## Checked
- A clean checkout of `03bf97a`: 271 tests pass, types check
- Real captures of 54 sites; search went from 24 to 27 of 30 expected sites in the first five
- Not checked: Docker build, Linux
