# How the system is built

```mermaid
flowchart TB
  subgraph Clients
    UI["Web app (web/)<br/>TypeScript + React 19, CSS (Tailwind 4), PixiJS canvas"]
    MCP["MCP server (mcp/)<br/>JavaScript"]
    CLI["Command line (src/cli/)<br/>TypeScript: import bookmarks, reprocess"]
  end

  subgraph Server["Server (src/), TypeScript on Bun"]
    API["HTTP API (Hono) + WebSocket"]
    QUEUE["Capture queue (in process)"]
    SEARCH["Search: words + meaning + looks"]
    AI["Models on this machine (Transformers.js)<br/>MiniLM, CLIP, SigLIP"]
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
  QUEUE --> AI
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

## Languages

TypeScript for the server and the web app, CSS for styling, SQL inside the TypeScript for SQLite,
and a little plain JavaScript for the MCP server and check scripts.
