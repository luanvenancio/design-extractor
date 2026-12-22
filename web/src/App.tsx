import { CanvasView } from "@/canvas/CanvasView"
import { Toaster } from "@/components/ui/sonner"
import { useLibrary } from "@/lib/api"

export default function App() {
  const library = useLibrary()
  return (
    <div className="flex h-full flex-col">
      <CanvasView items={library.items} jobs={library.jobs} connected={library.connected} loaded={library.loaded} error={library.error} onJobDone={library.finishJob} onChanged={library.refresh} />
      <Toaster position="bottom-right" />
    </div>
  )
}
