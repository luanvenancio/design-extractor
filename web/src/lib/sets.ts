// The sets, kept by the server. A change shows at once and is sent on its own, never as the whole list,
// so a second tab or a late Undo changes what is stored and overwrites nothing.
import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import type { SetView } from "./set-ideas"

const send = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`/api/sets${path}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}), keepalive: method !== "GET" })
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The library answered ${res.status}`)
  return res.status === 204 ? null : ((await res.json()) as unknown)
}

/** `finished` changes when a capture job ends: the server may have put its page in a set. */
export function useSets(finished = "") {
  const [all, setAll] = useState<SetView[]>([])
  // what is on screen, also for a change made before the next render
  const now = useRef<SetView[]>([])
  // requests go one at a time, so the server takes the changes in the order they were made
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const changes = useRef(0)
  const show = useCallback((next: SetView[]) => {
    now.current = next
    setAll(next)
  }, [])

  /** Reads what is stored, after anything still being sent. A change made meanwhile wins: it reads again itself. */
  const refresh = useCallback(() => {
    const before = changes.current
    queue.current = queue.current.then(async () => {
      if (before !== changes.current) return
      const { data } = (await send("GET", "")) as { data: SetView[] }
      if (before === changes.current) show(data)
    }).catch(() => {})
  }, [show])

  useEffect(() => refresh(), [refresh, finished])
  // another tab may have changed them
  useEffect(() => {
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [refresh])

  const change = (next: (sets: SetView[]) => SetView[], request: () => Promise<unknown>) => {
    changes.current++
    show(next(now.current))
    queue.current = queue.current.then(request).catch((e: unknown) => {
      toast(e instanceof Error ? e.message : "Could not save the set. Is the server running?")
      // what was shown did not happen: read what is stored
      window.setTimeout(refresh, 0)
    })
  }
  const edit = (id: string, f: (s: SetView) => SetView) => (sets: SetView[]) => sets.map((s) => (s.id === id ? f(s) : s))

  const list = all.filter((s) => !s.archived)
  return {
    sets: list,
    archived: all.filter((s) => s.archived),
    setsOf: (url: string) => list.filter((s) => s.urls.includes(url)),
    refresh,
    put(id: string, urls: readonly string[], on: boolean) {
      change(
        edit(id, (s) => ({ ...s, urls: on ? [...new Set([...s.urls, ...urls])] : s.urls.filter((u) => !urls.includes(u)) })),
        () => send("PUT", `/${id}/pages`, on ? { add: urls } : { remove: urls }),
      )
    },
    /** The id is made here, so the set can be opened before the server has answered. */
    create(name: string, urls: readonly string[]) {
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
      const set: SetView = { id, name: name.slice(0, 120), urls: [...new Set(urls)].slice(0, 2000), createdAt: Date.now(), archived: false }
      change((sets) => [...sets, set], () => send("POST", "", { id, name: set.name, urls: set.urls, createdAt: set.createdAt }))
      return id
    },
    rename(id: string, name: string) {
      change(edit(id, (s) => ({ ...s, name: name.slice(0, 120) })), () => send("PATCH", `/${id}`, { name: name.slice(0, 120) }))
    },
    archive(id: string, on: boolean) {
      change(edit(id, (s) => ({ ...s, archived: on })), () => send("PATCH", `/${id}`, { archived: on }))
    },
    /** For good. Returns what puts it back where it was. */
    remove(id: string) {
      const gone = now.current.find((s) => s.id === id)
      change((sets) => sets.filter((s) => s.id !== id), () => send("DELETE", `/${id}`))
      return () => {
        if (!gone) return
        change(
          (sets) => [...sets, gone].sort((a, b) => a.createdAt - b.createdAt),
          async () => {
            await send("POST", "", { id: gone.id, name: gone.name, urls: gone.urls.slice(0, 2000), createdAt: gone.createdAt })
            if (gone.urls.length > 2000) for (let i = 2000; i < gone.urls.length; i += 2000) await send("PUT", `/${gone.id}/pages`, { add: gone.urls.slice(i, i + 2000) })
            if (gone.archived) await send("PATCH", `/${gone.id}`, { archived: true })
          },
        )
      }
    },
  }
}
export type Sets = ReturnType<typeof useSets>
