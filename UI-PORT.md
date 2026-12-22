# UI port: what was built, what was not, what is left

Written 25 Oct 2026, after the six steps of porting the approved prototype (`prototype/web`)
into the product. Everything below was checked in headless Edge with screenshots. Nothing was
judged for feel, and nothing is committed.

## Running it

```powershell
$env:DATA_DIR = 'data-dev'; bun src/server.ts     # the server and the built UI, http://localhost:3000
bun run --cwd web build                           # rebuilds the UI into public/
bun run --cwd web dev                             # UI dev server on :5173, proxying /api and /ws to :3000
```

`data-dev/` is a throwaway library (the prototype's 48 links plus my test captures). The real
library is `data/`. Checks: `node web/bench/verify.mjs <folder>`, `generating-check.mjs`,
`detail-check.mjs`, `search-add-check.mjs`; `bun test` for the server (48 pass).

## Done

| Piece | Where |
|---|---|
| `web/` app: Vite, React 19, Tailwind 4, shadcn `radix-nova`, ReUI badge, Quiet tokens, Geist. Builds into `public/`; `pixi.js` pinned `~8.22.0` | `web/` |
| Canvas: no dragging, nothing overlaps, sticky columns, ungrouped by default, "Group by page type" toggle | `web/src/canvas/CanvasView.tsx`, `layout.ts` |
| GPU renderer only (the DOM one is removed) | `engine.ts`, `gpu.ts`, `picture-worker.ts` |
| Card pictures at 120/240/480/960/1280, made on first request and kept | `GET /api/captures/:id/image?w=` |
| Captures at 2x | harvester |
| "Visit, then read": live frames of the page being loaded, then the eyedropper over the stored picture | server `src/core/domain/progress.ts`; client `web/src/lib/generating.ts` |
| Capture details, layout D, with the decided motion | `web/src/components/CapturePanel.tsx` |
| Send to AI (brief, tokens, screenshot, zip) | `SendToAI.tsx`; texts from `GET /api/captures/:id/brief` |
| MCP server (list, search, get capture, get screenshot) over `/api` | `mcp/server.mjs` |
| Capture again, and Try again on a failure | `POST /api/captures/:id/recapture`, `POST /api/failures/:id/retry` |
| Dock C: search and add, recent searches, filters, Solid/Frost/Glass | `OmniBar.tsx`, `lib/omni.ts`, `omni.css` |
| Search results as a masonry group the camera flies to; clearing restores the camera | `CanvasView.tsx`, `GET /api/search` |
| Adding links: paste and drop at the pointer, the bar in the centre; a finished capture keeps its slot | `CanvasView.tsx` |

Connect the MCP server with `claude mcp add design-extractor -- node mcp/server.mjs` (from the
repo root, with the server running).

## Section 7 of DESIGN-DECISIONS.md, item by item

1. Palette with positions: done (server).
2. Page type: done, but weak (30 of 45 against the prototype's hand tags, which were its own invention).
3. Persisted failures, blocked and partial with reasons: done.
4. Progress events with live frames: done.
5. Several picture sizes at 2x: done, made lazily.
6. List and detail endpoints: done.
7. Captures that are not sites: not done (v2).
8. MCP server over stored captures: done; not yet tried from a real agent.
9. The panel's picture at once: partly. It shows the small picture the browser already has cached, then the full screenshot. It is not handed the canvas's own texture.
10. Capture again: done, but see the decision below.

## Not ported, on purpose

- **v2 by your decision:** images, videos and direct media links (media cards, file picker, `/media-proxy`). A pasted or dropped image gets a toast.
- **Dropped or comparison-only in the prototype:** the DOM renderer; the Repeat, Sweep and Generating labs; details layouts A, B and C; bar variants A, B, D and E; the accent-line, colour-wave and other sweep styles; the other four colour reveals; all prototype scaffolding.
- **Not recorded as decided, so left out:**
  - the match-score badge on result cards
  - tags as searches (tags render, but a click does nothing)
  - going to the existing card when a pasted link is already captured (the bar does offer "Go to" for a typed link)
  - sets, bookmarks import and export, find by colour or font, compare, Gemma, image-embedding search
- **Still open in `DESIGN-DECISIONS.md`:** the faint gray `#747474` (kept, never used for panel text); undo for "Remove" on a failed capture; the zoom control and dock jumping when the details open; wording of the Send to AI brief and the exact MCP tools.

## Decisions for you

1. **Capture again adds a second capture.** Captures are immutable originals, so the old one stays and you get two cards for one site. Keep both, or hide older ones of the same address?
2. **Search is words only,** because `@xenova/transformers` cannot load here (its `sharp@0.32.6` has no Windows build, and `pnpm-workspace.yaml` leaves `allowBuilds` unset). No embeddings, no visual tags. The "slow search" note mentions a language model that never loads. Approve the `sharp` build, or switch the adapter to the newer `@huggingface/transformers` you trialled?
3. **Two thirds of captures come out "Partial"** (27 of 45), mostly from `network_never_idle`, which depends on timing. Is that acceptable, or should the threshold change?

## Left to do

