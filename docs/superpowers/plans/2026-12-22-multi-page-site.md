# Several Pages of a Site: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offer more pages of a saved site, keep a site's cards side by side and level, and say on each card how many pages the site has.

**Architecture:** "Same site" is worked out from the address by one server function; nothing links captures in the database. The server sends `site` with every capture, failure and job, so the web app never computes it. Menu links are read during capture and kept in a derived table; ticked pages become ordinary capture jobs.

**Tech Stack:** Bun, Effect 4.2.1, SQLite, Playwright in a Node child, React 19, PixiJS 8.22, `tldts` (new).

**Spec:** `docs/superpowers/specs/2026-12-22-multi-page-site-design.md`

## Before Task 1

`web/src/{App.tsx,canvas/CanvasView.tsx,canvas/OmniBar.tsx,lib/api.ts}`, `public/index.html`, `web/src/lib/links.ts`, `web/src/variants/` and `src/web-links.test.ts` held another session's uncommitted work when this plan was written. Run `git status`. If it is still uncommitted, stop and ask the user to commit or settle it. Then re-read `CanvasView.tsx`: names below are from that uncommitted state.

## Global Constraints

- `effect` 4.2.1; `@types/bun` stays at 1.3.5. Install with `pnpm add`.
- Schema changes are additive; existing libraries open unchanged. Existing API shapes stay; new fields and endpoints are additive.
- No crawling; no page is captured that the user did not ask for. Adding a link never asks a question first.
- Playwright runs only in the Node runner.
- Candidates: at most 12, order pricing, docs, blog, changelog, about, customers, features, then the rest; nothing ticked in advance; no sign-in, sign-up or legal links.
- Badge: icon and "N pages", styled like the "Partial" flag, top right of the picture, only when N ≥ 2.
- Commit with explicit paths, never `git commit -a`. No pull request.
- After every task: `bun test`, `bunx tsc --noEmit`, and for web changes `bun run --cwd web build`.
- `public/` is build output of `web/`; commit it only if `git log -- public` shows that the repo does.

## Review Focus

- A suggested address that redirects (`/docs` → `/docs/intro`): once captured it is not offered again. (Task 4)
- A bookmarks import with 30 pages of one site: rows wrap, nothing overlaps. (Task 7)
- "Find pages" on a site that is offline or answers 4xx/5xx: an error line, nothing stored, the button stays. (Task 5)
- IP, `localhost:port`, punycode and unparseable addresses: each gets a site key, never a crash. (Task 1)
- A menu with hundreds of links, duplicates, `#` anchors, `mailto:` and files: at most 12 clean pages. (Task 4)

---

### Task 1: The same-site rule

**Files:** Create `src/core/logic/site.ts`, `src/core/logic/site.test.ts`. Modify `src/infra/queue/job-store.ts` (`keyOf`), `package.json`, `pnpm-lock.yaml`.

**Produces:** `siteKey(address: string): string` — registrable domain, shared hosts kept apart; `host[:port]` for IPs and `localhost`; the input itself when it is not an address.

- [ ] **Step 1: Failing test**

```ts
it.each([
  ["https://docs.acme.dev/a", "acme.dev"],
  ["https://www.acme.dev", "acme.dev"],
  ["https://shop.acme.co.uk", "acme.co.uk"],
  ["https://a.github.io/x", "a.github.io"],
  ["https://b.vercel.app", "b.vercel.app"],
  ["http://localhost:4000/x", "localhost:4000"],
  ["http://192.168.0.4:80", "192.168.0.4"],
  ["https://xn--bcher-kva.example.com", "example.com"],
  ["not an address", "not an address"],
])("%s is on %s", (url, key) => expect(siteKey(url)).toBe(key));
```

- [ ] **Step 2:** `bun test site.test` fails (no module).
- [ ] **Step 3:** `pnpm add tldts`; implement with `getDomain(hostname, { allowPrivateDomains: true })`, falling back to `URL.host`. Use `siteKey(key)` for `site` in `job-store.ts`.
- [ ] **Step 4:** In `job-store.test.ts` add: with `perSite = 1`, after adding `https://acme.dev` and `https://docs.acme.dev`, the second `claim(1)` returns null. `bun test` passes.
- [ ] **Step 5:** Commit "Treat a site's subdomains as one site".

### Task 2: Site and page count on the API

**Files:** Modify `src/infra/sqlite/library-queries.ts`, `src/infra/queue/in-process-queue.ts`, `src/infra/composition-root.ts` (only if it builds job events), `web/src/lib/api.ts`. Test `src/infra/http/routes/api.test.ts`, `src/infra/queue/in-process-queue.test.ts`.

**Consumes:** `siteKey`.

**Produces:** `CanvasCapture` gains `site: string`, `pages: number` (distinct stored addresses of the site), `firstCapturedAt: number` (earliest capture of this address). `CanvasFailure`, `JobEvent` and the `/api/jobs` rows gain `site: string`. The web types `Capture`, `Failure`, `Job` mirror them; `useLibrary` copies `site` in both `upsert` calls.

- [ ] **Step 1: Failing tests:** two addresses on one site with one captured twice → every card of the site has `pages: 2`, `firstCapturedAt` is the older time; a failure on the site has `site` and does not count; `?ids=` returns the same `pages`; a queued job event has `site`.
- [ ] **Step 2:** Run; fails on missing fields.
- [ ] **Step 3:** Implement. Count once per request from `SELECT DISTINCT url FROM captures`, mapped through `siteKey`; no schema change.
- [ ] **Step 4:** Tests, `tsc` and web build pass.
- [ ] **Step 5:** Commit "Say which site each card is on and how many pages it has".

### Task 3: Read and keep the menu links

**Files:** Modify `src/core/domain/types.ts`, `src/infra/external/playwright-harvester.adapter.ts`, `src/infra/external/capture-protocol.ts`, `src/infra/sqlite/schema.ts`, `src/app/usecases/capture-site.usecase.ts`, `src/infra/sqlite/library-queries.ts` (`deleteCapture`). Create `src/infra/sqlite/site-links.ts`. Test `src/app/usecases/capture-site.test.ts`.

**Produces:**
- `type PageLink = { readonly href: string; readonly text: string }`; `SiteSnapshot.links?: readonly PageLink[]` (absolute hrefs; also on the wire snapshot).
- Table `site_links(capture_id TEXT PRIMARY KEY, links_json TEXT NOT NULL, found_at INTEGER NOT NULL)`, not in `DISPOSABLE_INDEX_TABLES`.
- `saveLinks(db, captureId: string, links: readonly PageLink[]): void`, `readLinks(db, captureId): PageLink[] | null` (null = never read).

- [ ] **Step 1: Failing tests** with the fake harvester: a new capture stores its links; a recapture judged "unchanged" stores them on the prior capture; a page without links stores `[]`; `deleteCapture` removes the row; `contentHashOf` is equal with and without `links`.
- [ ] **Step 2:** Run; fails.
- [ ] **Step 3:** Implement. Selector: `header a[href], nav a[href], footer a[href], [role="navigation"] a[href]`; take `a.href` and trimmed text (`aria-label` when empty), first 300. A failure to read links gives `[]`, never fails the capture.
- [ ] **Step 4:** `bun test` and `tsc` pass.
- [ ] **Step 5:** Commit "Keep the menu links of each captured page".

### Task 4: Which pages to offer

**Files:** Create `src/core/logic/site-pages.ts`, `src/core/logic/site-pages.test.ts`. Modify `src/infra/sqlite/library-queries.ts`, `src/infra/http/contract.ts`, `src/infra/http/handlers.ts`. Test `api.test.ts`.

**Consumes:** `siteKey`, `readLinks`, `library.queue.jobs`.

**Produces:**
- `pageCandidates(pageUrl: string, links: readonly PageLink[], taken: ReadonlySet<string>): { url: string; label: string }[]` — `url` is `normalizeUrl`d; `label` is the link text, else the path.
- `GET /api/captures/:id/pages` → `{ links: "read" | "unread", saved: { id, url, title }[], candidates: { url, label }[] }`. `saved` is the newest capture of every other address of the site. 404 for an unknown id.

- [ ] **Step 1: Failing tests.** Pure: keeps only same-site pages (subdomain yes, other domain no); drops self, taken, duplicates after normalising, `#` anchors of self, `mailto:`, `tel:`, `.pdf .zip .dmg .exe .png .jpg`, and paths or texts matching `login|log-in|signin|sign-in|sign ?up|register|privacy|terms|cookie|legal`; orders `/about, /x, /blog, /pricing` plus `docs.acme.dev` as pricing, docs, blog, about, x (kind is matched on path, subdomain or text); 300 links → 12.
  API: an address is excluded when it equals a stored `url`, a normalised stored `url_raw` (requested `/docs`, stored `/docs/intro`), or a queued or running job; a capture with no row answers `links: "unread"`, `candidates: []`.
- [ ] **Step 2:** Run; fails.
- [ ] **Step 3:** Implement; add `HttpApiEndpoint.get("pages", "/captures/:id/pages", …)`.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit "Offer the other pages of a saved site".

### Task 5: "Find pages" for older captures

**Files:** Modify `src/core/domain/ports.ts`, `src/infra/external/{capture-protocol,capture-runner,playwright-harvester.adapter,subprocess-harvester}.ts`, `fixtures/fake-runner.mjs`, `src/infra/composition-root.ts`, `src/infra/http/{contract,handlers}.ts`. Test `subprocess-harvester.test.ts`, `api.test.ts`.

**Consumes:** `saveLinks`, `PageLink`, the Task 4 response.

**Produces:**
- `IHarvester.links(url: string): Effect.Effect<PageLink[], HarvestError>`
- `RunnerRequest` gains `{ type: "links", id, url }`; the Ok value is `{ links: PageLink[] }`.
- `Library.findLinks(url: string): Promise<PageLink[]>` (rejects with the `HarvestError`). Use `Layer.provideMerge` so the runtime holds the harvester.
- `POST /api/captures/:id/pages` → the GET body after reading; 502 `{ error: "Could not read the site's menu" }` on failure.

- [ ] **Step 1: Failing tests:** fake runner answers a `links` request; a crash mid-request is retried like a capture; the POST stores links and adds no row to `captures` or `capture_jobs`; a failing harvester gives 502 and `links` stays `"unread"`.
- [ ] **Step 2:** Run; fails.
- [ ] **Step 3:** Implement. Share the request/answer path of `ask` for both kinds. The visit loads the page, waits briefly for network idle, reads links with Task 3's reader and closes; no scroll or screenshot; status ≥ 400 is a failure. It does not go through the queue (one click, one visit). Fix any other fake `IHarvester` that `tsc` reports.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit "Read a site's menu for captures made before links were kept".

### Task 6: Keep a site together in the canvas order

**Files:** Create `web/src/canvas/sites.ts`, `src/web-sites.test.ts`. Modify `web/src/canvas/CanvasView.tsx`.

**Produces:** `gatherSites(order: readonly string[], siteOf: (id: string) => string | undefined, rankOf: (id: string) => number, fresh: ReadonlySet<string>): string[]` — members of a site sit together at the position of its first member not in `fresh` (else its first member), sorted by `rankOf` ascending, ties keeping their order; ids without a site do not move relative to each other.

- [ ] **Step 1: Failing tests** with `siteOf` = the id's first letter: `["a1","b1","a2"]` → `["a1","a2","b1"]`; with `a3` fresh at the front, `["a3","b1","a1","a2"]` → `["b1","a1","a2","a3"]`; all fresh gathers at the first; applying it twice changes nothing.
- [ ] **Step 2:** `bun test web-sites` fails.
- [ ] **Step 3:** Implement, and call it on `next` just before `order.current = next`. `siteOf`: the node's `site` (a job's is `job.site`; queue card: undefined). `rankOf`: `firstCapturedAt`, `attemptedAt` for failures, `Infinity` for jobs. `fresh`: ids in `added`, except on the first fill.
- [ ] **Step 4:** Tests and build pass.
- [ ] **Step 5:** Commit "Keep a site's cards next to each other".

### Task 7: Level rows

**Files:** Modify `web/src/canvas/layout.ts`, `web/src/canvas/CanvasView.tsx`. Create `src/web-layout.test.ts`.

**Consumes:** the gathered order.

**Produces:** `GroupInput.siteOf?: (id: string) => string | undefined`, set only on the ungrouped `"all"` group (results and page-type groups leave it unset).

Run = consecutive ids with one site, two or more. It is placed in chunks of at most `cols`. Each chunk takes `k` adjacent columns, all cards at `y = max(tops of those columns)`; then each of those tops moves past its own card. The window is the remembered column of the chunk's first card, clamped to `cols - k`; with none remembered, the window with the smallest `y`, leftmost on a tie. Remember every column in the sticky map.

- [ ] **Step 1: Failing tests** (`computeLayout` with `wide`, fixed heights): the three cards of a site share one `y` in adjacent columns; a card after the site sits below, not above it; a site of `cols + 2` pages makes two level rows; no two rects overlap for 200 random heights with several sites; adding a page to a site keeps the site's first column when it fits and shifts it left when at the edge; without `siteOf` the result equals today's.
- [ ] **Step 2:** `bun test web-layout` fails.
- [ ] **Step 3:** Implement in `block()`; a single card keeps today's path.
- [ ] **Step 4:** Tests and build pass.
- [ ] **Step 5:** Commit "Line a site's pages up level".

### Task 8: The badge

**Files:** Modify `web/src/components/cards.tsx`, `web/src/canvas/{engine.ts,gpu.ts,canvas.css,CanvasView.tsx}`.

**Consumes:** `Capture.pages`.

- [ ] **Step 1:** `CaptureCard` renders `<span className="card-pages">{capture.pages} pages</span>` when `pages >= 2`; style it like `.card-flag` at the top right and hide it with the flag under `.cv.gpu` and `.cv.far`.
- [ ] **Step 2:** `engine.ts` passes `badge: words(".card-pages")`. In `gpu.ts`, `flagSprite(label, right = true)` draws a two-overlapping-squares icon (11 px) before the text and widens the pill by 15 px; cache flags by label and side.
- [ ] **Step 3:** In `CanvasView.tsx`, add `pages` to the capture node's `key` so the card is re-read when it changes, and drop the hover versions pill by 26 px when the card has the badge, since both use the top right.
- [ ] **Step 4:** Build passes. Badge checked by eye in Task 9.
- [ ] **Step 5:** Commit "Show how many pages a site has on its cards".

### Task 9: The panel section, and a look at it all

**Files:** Create `web/src/components/SitePages.tsx`, `web/bench/site-check.mjs`. Modify `web/src/components/CapturePanel.tsx`, `web/src/canvas/CanvasView.tsx`, `web/src/lib/api.ts`, `docs/architecture.md`.

**Consumes:** both `/pages` endpoints, `addLinks`, `onJump`'s select-and-fly.

**Produces:** `fetchSitePages(id)`, `findSitePages(id)`; `<SitePages item onOpen(id) onAdd(urls) refreshKey />`, a `Sec` titled "More pages of this site" placed above History.

- [ ] **Step 1:** Build the section. Saved pages are buttons (title and path) that open that card. Candidates are unticked checkboxes showing label and address; the button reads "Capture N pages" (singular "page") and is disabled at 0. `"unread"` shows a "Find pages" button ("Reading the menu…" while busy; the 502 text stays with the button). Read with nothing to offer and nothing saved: "No other pages found in this site's menu." Refetch when `refreshKey` (saved captures plus open jobs of the site) changes; ignore answers for a capture no longer shown.
- [ ] **Step 2:** Wire `onAdd` to `addLinks` and `onOpen` to what `onJump` does.
- [ ] **Step 3:** `site-check.mjs`, like `verify.mjs`: seed or reuse a `DATA_DIR` with two multi-page sites, screenshot the canvas at fit and at 100%, a hover on a card with versions, the panel before and after ticking, and a search result. Run `node web/bench/site-check.mjs <scratch folder>` against `bun src/server.ts`, and look at every picture: level rows, badge, no overlap, pill not on badge.
- [ ] **Step 4:** Add to `docs/architecture.md` under "How an import runs": how "same site" is decided and where menu links are kept.
- [ ] **Step 5:** Commit "Add more pages of a site from the details panel", then ask the user to judge it by eye on their library (empty space from level rows especially).
