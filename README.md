# Design Extractor

Bookmarks are contextless and screenshots aren't searchable. This is my approach to fixing that.

Design Extractor is a self-hosted backend that captures websites, extracts quantifiable design signals (DOM structure, fonts, colors), and uses vector embeddings to enable semantic search. The goal is to build a personal, searchable archive of web design inspiration, letting you find sites based on abstract concepts like "minimalist sites with dark themes" instead of just by URL.

This project is also a deep dive into building a resilient, fault-tolerant system using modern TypeScript tooling.

## Importing bookmarks

With the server running (`bun src/server.ts`): `bun run import <bookmarks.html> --folder "Name"`, then follow and control it with `bun run jobs [status|pause|resume|cancel [id]|limit <pages>|site-limit <n>]`.

## The Core Problem

Saving a URL is easy. Remembering _why_ you saved it is hard. This project aims to automate the "remembering" part by analyzing the structural and aesthetic properties of a site at the time of capture. The entire architecture is built to support this goal reliably.

## Technical Deep Dive

The system is architected as a decoupled API and worker setup, orchestrated by a message queue. This prevents long-running capture jobs from ever blocking the main server.

Here's the flow for a single capture job:

1.  **Job Queuing:** A request with a URL arrives at a lightweight Hono server via WebSocket. The server's only job is to validate the URL and push a capture job into a BullMQ queue on Redis. This makes the API fast and resilient to load.

2.  **Asynchronous Capture (Worker):** A separate worker process picks up the job. It spawns a headless Playwright (Chromium) instance to perform the capture, which includes:

    - **Recording a video** of the page load and initial scroll to capture the "feel" and any entry animations.
    - **Taking a full-page screenshot** for a static visual reference.

3.  **Signal Extraction:** The worker then runs a script within the page context to extract quantifiable **design signals**, such as:

    - DOM depth and total node count (complexity).
    - Typography ratios (e.g., H1 vs. body font size), font families, and weights.
    - Page layout metrics (total height, main content width).
    - Dominant foreground and background colors.

4.  **AI Enrichment & Embedding:** The raw snapshot is enriched using the `@xenova/transformers` library running locally:

    - The screenshot is passed to a **CLIP vision model** to generate descriptive tags ("minimalist", "corporate", "brutalista").
    - The collected signals are synthesized into a **design description** (e.g., "A site with editorial typography and a complex layout...").
    - This description is then converted into a **384-dimension vector embedding** using an `all-MiniLM-L6-v2` model.

5.  **Persistence:** The complete snapshot data (including signals, AI tags, and media paths) and the vector embedding are saved to a PostgreSQL database using Drizzle ORM. The `pgvector` extension enables efficient nearest-neighbor searches on the embeddings.

## Key Architectural Principles

- **Fault-Tolerance (Railway Oriented Programming):** The entire capture and analysis process is wrapped in a pipeline that treats errors as expected outcomes. A failure in an optional, non-critical step (like AI tagging or video saving) is logged but **will not** crash the entire job. The core data is preserved.
- **Decoupled API and Worker:** This is the most critical design choice. The API should always be available and fast. The heavy lifting is offloaded to one or more background workers, making the system scalable and resilient.
- **Explicit Configuration:** There's no magic. All service connections (DB, Redis) and tool configurations (Drizzle Kit) are explicit, using environment variables and dedicated config files to ensure the system is predictable and easy to debug.

## Tech Stack

- **Runtime:** Bun
- **Backend Framework:** Hono
- **Job Queue:** BullMQ on Redis
- **Database:** PostgreSQL with pgvector
- **ORM / Query Builder:** Drizzle ORM
- **Browser Automation:** Playwright (Chromium)
- **AI / Embeddings:** `@xenova/transformers`
- **Validation:** Zod
- **Containerization:** Docker & Docker Compose

## Local Development Setup

### Prerequisites

- Docker & Docker Compose
- Bun (`v1.0` or higher)

### 1. Config

First, clone the repo and set up your local environment file.

```bash
git clone https://github.com/your-username/visual-memory.git
cd visual-memory
cp .env.example .env
```

_(The defaults in `.env` are already configured for the Docker setup.)_

### 2. Launch Services

This command builds the `app` container and starts Postgres and Redis.

```bash
docker-compose up --build -d
```

The API server will start automatically (with hot-reloading enabled).

### 3. Run DB Migration

The database starts empty. To create the tables defined in the schema, run the Drizzle `push` command. This needs to be done in a **separate terminal**.

```bash
docker-compose exec app bun db:push
```

### 4. Start the Worker

The job processor runs as a separate process. In a **third terminal**, start the worker:

```bash
docker-compose exec app bun src/worker.ts
```

The system is now fully operational. You can access the frontend at **[http://localhost:3000](http://localhost:3000)** to start capturing sites.

## Roadmap / TODOs

- [ ] **Observability:** Add a UI like BullMQ Arena to monitor job queues in real-time.
- [ ] **End-to-End Tests:** Write a Playwright test suite to automate testing the full capture-and-search flow.
- [ ] **Advanced Signal Extraction:** Dig deeper into typography (variable font axes?) and color analysis (full palette extraction).
- [ ] **Rate Limiting:** Add basic rate limiting to the API endpoints.
