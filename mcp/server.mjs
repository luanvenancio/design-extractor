#!/usr/bin/env node
// MCP server for Design Extractor: lets an AI agent list captures, search them, read one
// capture's design and look at its screenshot. It talks to the running server over /api
// (DESIGN_EXTRACTOR_URL, default http://localhost:3000), so start `bun src/server.ts` first.
// No dependencies: MCP over stdio is one JSON-RPC message per line.
//
// Connect it to Claude Code, from the repo root:
//   claude mcp add design-extractor -- node mcp/server.mjs
// (`node mcp/server.mjs --where` prints the same command with the full path.)
import path from "path"
import { fileURLToPath } from "url"
import { createInterface } from "readline"

const here = path.dirname(fileURLToPath(import.meta.url))
if (process.argv.includes("--where")) {
  console.log(`claude mcp add design-extractor -- node "${path.join(here, "server.mjs")}"`)
  process.exit(0)
}

const BASE = (process.env.DESIGN_EXTRACTOR_URL ?? "http://localhost:3000").replace(/\/$/, "")

class Down extends Error {}
const get = async (url) => {
  let res
  try {
    res = await fetch(BASE + url)
  } catch {
    throw new Down(`Design Extractor is not running at ${BASE}. Start it with "bun src/server.ts" and try again.`)
  }
  return res
}
const json = async (url) => {
  const res = await get(url)
  if (!res.ok) throw new Error(`The library answered ${res.status} for ${url}`)
  return res.json()
}

const host = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "")
  } catch {
    return u
  }
}
const line = (c) => `${c.id.slice(0, 8)}  ${c.status.padEnd(8)}  ${host(c.url)}  —  ${(c.title || host(c.url)).slice(0, 70)}`

const captures = async () => (await json("/api/captures")).data.filter((x) => x.kind === "capture")
/** An id, its first characters, or the site's host name. */
const find = async (id) => {
  const key = String(id ?? "").trim().toLowerCase()
  if (!key) return null
  const all = await captures()
  const h = key.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "")
  return all.find((c) => c.id === key) ?? all.find((c) => c.id.startsWith(key)) ?? all.find((c) => host(c.url) === h) ?? null
}

const text = (t) => ({ content: [{ type: "text", text: t }] })
const fail = (t) => ({ content: [{ type: "text", text: t }], isError: true })
const idArg = { type: "object", properties: { id: { type: "string", description: "A capture id, its first 8 characters, or the site's host name (for example linear.app)" } }, required: ["id"] }
const missing = (id) => fail(`No capture matches "${id}". Call list_captures to see the ids.`)

const TOOLS = [
  {
    name: "search_sections",
    description: "Find the parts of captured pages that match a description, such as 'frequently asked questions' or 'footer with newsletter signup'. Use it when you need how one thing was solved, rather than a whole site.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    run: async ({ query }) => {
      const q = String(query ?? "").trim()
      if (!q) return fail("Describe the part you are looking for.")
      const { data } = await json(`/api/sections?q=${encodeURIComponent(q)}&limit=10`)
      if (!data.length) return text(`No section matches "${q}".`)
      return text(data.map((s) => `${s.captureId.slice(0, 8)}  section ${s.index}  ${s.kind ?? ""}  ${host(s.url)}  —  ${s.text.slice(0, 90)}`).join("\n") + "\n\nCall get_section to see one.")
    },
  },
  {
    name: "get_section",
    description: "The picture of one section found by search_sections.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, section: { type: "number" } }, required: ["id", "section"] },
    run: async ({ id, section }) => {
      const c = await find(id)
      if (!c) return missing(id)
      const res = await get(`/api/captures/${c.id}/sections/${Number(section)}`)
      if (!res.ok) return fail(`That section is not available (${res.status}).`)
      return { content: [{ type: "image", data: Buffer.from(await res.arrayBuffer()).toString("base64"), mimeType: "image/jpeg" }, { type: "text", text: `Section ${section} of ${c.url}.` }] }
    },
  },
  {
    name: "list_captures",
    description: "List the captured web pages in Design Extractor: id, state, host and title. Start here to find a capture to use as a design base.",
    inputSchema: { type: "object", properties: {} },
    run: async () => {
      const all = await captures()
      return text(`${all.length} captures. "partial" ones have gaps, "blocked" ones show a block page instead of the site.\n\n${all.map(line).join("\n")}`)
    },
  },
  {
    name: "search_captures",
    description: "Find captures by words (title, address, style tags). Blocked pages are left out.",
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    run: async ({ query }) => {
      const q = String(query ?? "").trim()
      if (!q) return fail("Give at least one word to search for.")
      const found = await json(`/api/search?q=${encodeURIComponent(q)}&limit=12`)
      const byId = new Map((await captures()).map((c) => [c.id, c]))
      const hits = found.data.map((h) => byId.get(h.id)).filter((c) => c && c.status !== "blocked")
      return text(hits.length ? hits.map(line).join("\n") : `Nothing matches "${q}". Try list_captures.`)
    },
  },
  {
    name: "get_capture",
    description: "The design of one captured page, to use as the base for a design: palette with shares, guessed colour roles, fonts, page proportions, style tags, what the capture is missing, and CSS variables.",
    inputSchema: idArg,
    run: async ({ id }) => {
      const c = await find(id)
      if (!c) return missing(id)
      const res = await get(`/api/captures/${c.id}/brief?format=design&withTokens=1`)
      return res.ok ? text((await res.text()) + "\nCall get_screenshot to see the page.\n") : fail(`The library answered ${res.status}.`)
    },
  },
  {
    name: "get_screenshot",
    description: "The screenshot of one captured page (the top of the page, 1,280 px wide), as an image. Look at it before building: it is the truth the measured values only summarise.",
    inputSchema: idArg,
    run: async ({ id }) => {
      const c = await find(id)
      if (!c) return missing(id)
      const res = await get(`/api/captures/${c.id}/image?w=1280`)
      if (!res.ok) return fail(`The screenshot of ${host(c.url)} is not available (${res.status}).`)
      const data = Buffer.from(await res.arrayBuffer()).toString("base64")
      return { content: [{ type: "image", data, mimeType: "image/jpeg" }, { type: "text", text: `Top of ${c.url}.` }] }
    },
  },
]

const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n")
createInterface({ input: process.stdin }).on("line", async (raw) => {
  let msg
  try {
    msg = JSON.parse(raw)
  } catch {
    return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })
  }
  const { id, method, params } = msg
  if (id === undefined) return // a notification: nothing to answer
  const ok = (result) => send({ jsonrpc: "2.0", id, result })
  if (method === "initialize") return ok({ protocolVersion: params?.protocolVersion ?? "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "design-extractor", version: "0.1.0" }, instructions: "Captured web page designs. Use list_captures or search_captures to find one, then get_capture and get_screenshot to use it as the base for a design." })
  if (method === "ping") return ok({})
  if (method === "tools/list") return ok({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === params?.name)
    if (!tool) return send({ jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${params?.name}` } })
    try {
      return ok(await tool.run(params.arguments ?? {}))
    } catch (e) {
      return ok(fail(String(e?.message ?? e)))
    }
  }
  send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } })
})
