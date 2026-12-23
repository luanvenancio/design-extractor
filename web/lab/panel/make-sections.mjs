// THROWAWAY: the detail answer does not carry sections, so the lab reads them from its library copy.
import { DatabaseSync } from "node:sqlite"
import { writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const db = new DatabaseSync(fileURLToPath(new URL("../../../data-panel/library.db", import.meta.url)), { readOnly: true })
const out = {}
for (const r of db.prepare("select capture_id id, payload_json p from enrichments where kind = 'sections'").all())
  out[r.id] = JSON.parse(r.p).sections.map(({ top, height, kind, text }) => ({ top, height, kind, text: text.slice(0, 160) }))
writeFileSync(new URL("./sections.json", import.meta.url), JSON.stringify(out))
console.log(Object.keys(out).length, "captures with sections")
