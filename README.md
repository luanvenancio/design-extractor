# Design Extractor

Bookmarks are contextless and screenshots aren't searchable. Design Extractor captures websites, keeps a picture of each page with its colours, fonts and text, and lets you find them again by what they said or how they looked. Everything runs on your machine.

## Install on Windows

In PowerShell:

```powershell
irm https://raw.githubusercontent.com/luanvenancio/design-extractor/master/desktop/install.ps1 | iex
```

The window opens within a few seconds and finishes setting up (57 MB) while you use it. The same line updates it. It needs 64-bit Windows 10 or 11 and no administrator rights. More in [desktop/](desktop/README.md).

## Save from the browser

The [extension](extension/README.md) saves the page you are on with one click.

## Run it from the source

You need [Bun](https://bun.sh), [Node.js](https://nodejs.org) (the browser is driven from it) and Edge, Chrome or Playwright's Chromium.

From the repository root, in PowerShell:

```powershell
bun install
bun install --cwd web
bun run --cwd web build
bun src/server.ts
```

Then open http://localhost:3000. On the first start the search models (200 MB) are downloaded in the background into the library's folder. Everything else works meanwhile, and search uses words only until they are there; a download cut off carries on at the next start.

Or with Docker: `docker compose up --build -d`.

## Settings

| Variable | Default | What it is |
|---|---|---|
| `MODELS_DIR` | `DATA_DIR/models` | Where the search models are kept |
| `DATA_DIR` | `data` | The library: database, screenshots, everything |
| `PORT` | `3000` | |
| `HOST` | `127.0.0.1` | The interface listened on. The API has **no login**: `0.0.0.0` lets anyone on your network read and change the library |
| `CAPTURE_CONCURRENCY` | `3` | Pages captured at once, up to 8 |
| `LOG_LEVEL` | `info` | |

## Importing bookmarks

With the server running: `bun run import <bookmarks.html> --folder "Name"`, then follow and control it with `bun run jobs [status|pause|resume|cancel [id]|limit <pages>|site-limit <n>]`.

## Looking after the library

- `bun run backup <empty folder>` copies the library, also while the server runs. Don't copy the folder by hand while it does.
- `bun run reprocess` rebuilds derived results (page text, vectors, search index) from the stored captures.
- One server per library: a second one on the same folder refuses to start.

## How it works

One Bun server keeps the library in SQLite and files, runs the capture queue and the models, and serves the web app. A Node child process drives the browser. See [docs/architecture.md](docs/architecture.md).

Search uses words (your notes, titles, addresses and the page's text), the meaning of a generated description, the look of the screenshot, colours and fonts. `bun eval/real.ts <copy of a library>` measures it against `eval/real-queries.json`.

Captures made before page text was kept are not found by their text until captured again.

## Traces and metrics

The app can send its traces, metrics and logs over OTLP to a local [Aspire Dashboard](https://aspire.dev/dashboard/standalone/). From the repository root, in PowerShell:

```powershell
docker compose -f compose.observability.yaml -p design-extractor-observability up -d
$env:OTEL_EXPORTER_OTLP_ENDPOINT="http://localhost:4318"; bun src/server.ts
```

Then open http://localhost:18888. Without `OTEL_EXPORTER_OTLP_ENDPOINT` nothing is sent. The dashboard keeps what it receives in memory, so restarting it clears it.

## Tests

`bun test`

## Licence

[MIT](LICENSE)
