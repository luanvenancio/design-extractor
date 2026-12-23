// One request to /api/sets.

/** The browser refuses a request that may outlive the page when its body is over 64 KB. */
const KEEPALIVE_LIMIT = 60_000

export const send = async (method: string, path: string, body?: unknown): Promise<unknown> => {
  const json = body ? JSON.stringify(body) : undefined
  const res = await fetch(`/api/sets${path}`, {
    method,
    ...(json ? { headers: { "content-type": "application/json" }, body: json } : {}),
    // a change made just before the tab is closed still arrives
    keepalive: method !== "GET" && (json ? new Blob([json]).size : 0) < KEEPALIVE_LIMIT,
  })
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `The library answered ${res.status}`)
  return res.status === 204 ? null : res.json()
}
