# Several pages of a site

Status: written, waiting for approval.

## Why

The user reuses a site for the feel of the whole page and for how it solved one case. When they come back they are after a **case** (one pricing page, say), and the site is context. The screenshot canvas stays central.

## Goals

- Add more pages of a site already in the library without hunting for their addresses.
- Every page is a full card, found and opened on its own.
- A site's pages can be seen together, and a card says when its site has more.

## Non-goals and anti-goals

- No crawling, and no page captured that the user did not ask for.
- No site card that hides pages; no stacked-cards effect.
- Adding a link must not get slower or ask a question first.
- No joining or separating sites by hand.
- The review of all card interactions and animations is separate work, designed after this.

## Approaches

| Approach | Gets | Costs |
|---|---|---|
| **A. Site worked out from the address (picked)** | Saved pages, pasted links and imports group with no extra step. | No hand correction. |
| B. Stored link between pages | Grouping could be corrected by hand. | Backfill, and rules for when link and address disagree. |
| C. One combined job per set | One progress bar and cancel. | Pause, cancel and retry differ from the rest; still needs A or B. |

A was picked because it covers every requirement with the least to go wrong, and B can be added on top later. The capture-on-Effect design expected a parent column (B) and a possible `Workflow` (C); neither is needed.

## Behaviour

Decided by the user unless marked "(call)".

### Same site
- (call) Same registrable domain: `docs.acme.dev` and `acme.dev` are one site. Shared hosts (`a.github.io`, `b.github.io`, `*.vercel.app`) stay separate. IP addresses and `localhost` group by host and port.
- (call) The page address is the one stored with the capture (after redirects, normalised).
- (call) The same rule replaces the hostname in the queue's per-site limit.
- A company keeping docs on another domain is two sites, and that domain is not suggested.

### Offering pages
- The details panel of a capture has "More pages of this site": the site's saved pages (click opens that one) and pages that could be added (tick, then "Capture N pages").
- (call) Nothing is ticked in advance.
- (call) Candidates are the same-site links in the captured page's header, navigation and footer. They are read during capture and stored, so opening the panel visits nothing.
- (call) Order: pricing, docs, blog, changelog, about, customers, features, then the rest; at most 12. Sign-in, sign-up and legal links are left out. Addresses already saved or queued are not offered.
- (call) Captures made before this have no stored links (the saved page copy does not hold them). Their panel has a "Find pages" button that visits the page once, reads the links and saves no new capture.
- (call) If no links are found, the panel says so in one line.
- Ticked pages are ordinary capture jobs: same queue, progress, pause, cancel, failures and retry.

### Canvas
- Pages of one site sit side by side, **level**: they start at the same height in adjacent columns. The user accepts the empty space this leaves above the shorter columns.
- (call) A site with more pages than there are columns continues in further level rows. So does a site in a narrow group (results are exempt).
- (call) Cards after a site are placed below its pages, not into the space above them.
- (call) A new page that needs the site to move takes the rest of the site with it, gliding as other cards do.
- (call) A new page lands after the last card of its site. Captures, running jobs and failures of a site stay together.
- (call) Pages already saved are grouped too, so some cards move once.
- (call) Group by page type, when on, wins over keeping a site together.

### Badge
- A card whose site has two or more saved pages shows an icon and "N pages", styled like the "Partial" flag, top right of the picture, on the canvas and in results.
- (call) N counts distinct saved addresses; versions, failures and running jobs do not count. Hidden while the card is too small for flags.

### Search, versions, import, delete
- (call) Search returns matching pages, ranked as today. Other pages of the site are not pulled in; results are not rearranged by site.
- (call) Versions, notes and "Capture again" stay per page.
- (call) Bookmarks import captures only the bookmarked links; they group by site like any other.
- (call) Deleting removes that page only.

## Constraints

- Capture runs in the Node child process; link reading happens there and travels through the runner protocol.
- Schema changes are additive; existing libraries open unchanged. Stored links are derived data, not a change to `captures`.
- Existing API shapes stay; new fields and endpoints are additive.
- Cards are drawn on the GPU: the badge is drawn there, like the flags.

## Testing

- Unit: the same-site rule (subdomains, shared hosts, IP, localhost, `www`), link filtering and ordering, neighbour ordering and layout.
- Use case and API: links stored at capture, "Find pages" saves no capture, saved and queued addresses not offered, page counts.
- By eye, on real data: canvas with several multi-page sites, the badge, the panel list.

## Left to the builder

The library used for registrable domains, where links are stored, endpoint names, link-matching patterns, the icon.
