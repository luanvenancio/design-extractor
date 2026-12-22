import { lazy, Suspense } from "react"

import { CanvasView } from "@/canvas/CanvasView"
import { Toaster } from "@/components/ui/sonner"
import { useLibrary } from "@/lib/api"

// Variant harness, dev server only: ?__variant=… shows the queue candidates on simulated captures.
const QueueHarness = import.meta.env.DEV && new URLSearchParams(location.search).has("__variant") ? lazy(() => import("@/variants/QueueHarness")) : null

export default function App() {
  if (QueueHarness)
    return (
      <Suspense>
        <QueueHarness />
        <Toaster position="bottom-right" />
      </Suspense>
    )
  return <Library />
}

function Library() {
  const library = useLibrary()
  return (
    <div className="flex h-full flex-col">
      <CanvasView items={library.items} jobs={library.jobs} loaded={library.loaded} error={library.error} onJobDone={library.finishJob} onChanged={library.refresh} />
      <Toaster position="bottom-right" />
    </div>
  )
}
