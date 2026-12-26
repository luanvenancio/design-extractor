# How the system is built

```mermaid
flowchart TB
  subgraph Clients
    UI["Web app (web/)<br/>TypeScript + React 19, CSS (Tailwind 4), PixiJS canvas"]
    MCP["MCP server (mcp/)<br/>JavaScript"]
    CLI["Command line (src/cli/)<br/>TypeScript: import bookmarks, control jobs, reprocess"]
  end

  subgraph Server["Server (src/), TypeScript on Bun"]
    API["HTTP API (Effect HttpApi) + WebSocket"]
    QUEUE["Capture queue (Effect, jobs kept in SQLite)"]
    WORKER["Model worker<br/>fills in tags and vectors"]
    SEARCH["Search: words + meaning + looks"]
    AI["Models on this machine (Transformers.js)<br/>MiniLM, SigLIP"]
  end

  subgraph Capture["Capture process (Node child)"]
    PW["Playwright driving Edge or Chrome<br/>retries and timeouts with Effect 4"]
  end

  subgraph Store["Library folder (data/)"]
    DB[("SQLite<br/>captures, derived data, notes, search index")]
    FILES[("Files<br/>screenshots, page snapshots")]
  end

  UI -->|"/api, /ws"| API
  MCP -->|/api| API
  CLI -->|/api| API
  API --> QUEUE --> PW
  PW --> FILES
  QUEUE --> DB
  QUEUE -->|wakes| WORKER
  WORKER --> AI
  WORKER --> DB
  API --> SEARCH --> DB
  SEARCH --> AI
```

## Where things live

| Folder | What it does |
|---|---|
| `src/core` | Domain types and pure rules (page type, status, bookmarks) |
| `src/app` | Use cases: capture a site, search, write the "Send to AI" texts |
| `src/infra` | Database, files, browser, models, queue, HTTP routes |
| `web/src` | Canvas, details panel, search bar. Builds into `public/` |
| `mcp` | Lets an AI agent read the library |

## How the server is written

- Anything that touches the database, files, models or network returns an Effect with a typed error (`src/core/errors`). Pure rules stay plain functions.
- SQL is plain `bun:sqlite`, wrapped by `query()` in `src/infra/sqlite/query.ts`: one call per function, so transactions stay whole.
- The composition root wires layers for the database, models, search, harvester and queue. Shutdown releases the queue, then the browser runner, then the database.
- One server per library folder, held by a lock on `server.lock`. Blobs and card pictures are written under a temporary name and renamed.
- The models' files are pinned by checksum in `src/infra/external/model-files.ts` and downloaded on the first start. Until they are there every model call fails at once, so a search is answered with words and nothing waits. When they arrive the model worker goes through what was saved before.
- Models load when the server starts, if the library holds anything.
- Models run one inference at a time. The permit is inside the Models service, so search, the model worker and version comparison all share it.

## How an import runs

- Every link is a row in `capture_jobs`. A restart or Ctrl+C puts unfinished jobs back in the queue; a job that was running at two unclean stops becomes a failure.
- 3 pages at once (`CAPTURE_CONCURRENCY`) and 1 per site. Both can be changed while it runs, and are saved.
- `bun run jobs [status|pause|resume|cancel [id]|limit <pages>|site-limit <n>]`, or `GET`/`PATCH /api/queue` and `DELETE /api/jobs[/:id]`.
- A capture runner that crashes or goes silent is replaced and the capture tried again, 3 times in all.
- A job is done once the capture is saved. Model results follow, one at a time.
- Same site means the same registrable domain of the stored (normalised, after redirects) address: `docs.acme.dev` and `acme.dev` are one site, tenants of shared hosts (`a.github.io`, `*.vercel.app`) are not, and IP addresses and `localhost` go by host and port (`siteKey` in `src/core/logic/site.ts`, with `tldts`). The per-site limit uses the same rule.
- Each visit reads the links in the page's header, navigation and footer and keeps them in `site_links`, one row per capture (no row: never read; captures from before it get one from "Find pages", `POST /api/captures/:id/pages`). `GET /api/captures/:id/pages` offers from them the same-site pages not saved, queued or seen (`seen_addresses`), filtered and ordered by `pageCandidates` in `src/core/logic/site-pages.ts`. They are derived data: `captures` is unchanged.

## Sets

- A set is a named group of saved pages. `sets` and `set_pages` hold them, by the page's stored address (`captures.url`), so capturing a page again keeps it in. Nothing regenerates these tables.
- `GET`/`POST /api/sets`, `PATCH`/`DELETE /api/sets/:id`, `PUT /api/sets/:id/pages`. Pages are changed by adding and removing, never by sending the whole list.
- `POST /api/captures` takes a `set`: `job_sets` remembers it, and the saved address (after redirects) joins when the job ends `done` or `unchanged`, unless the set was deleted or archived meanwhile. A failed capture that is retried does not rejoin.
- Page types are not stored as sets: the web app derives them (`web/src/lib/set-ideas.ts`), with the suggestions for a set.
- Archiving before deleting is a rule of the interface; the API deletes any set.

## Languages

TypeScript for the server and the web app, CSS for styling, SQL inside the TypeScript for SQLite,
and a little plain JavaScript for the MCP server and check scripts.
