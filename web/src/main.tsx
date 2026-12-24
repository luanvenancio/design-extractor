import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import "./canvas/canvas.css"
import "./canvas/generating.css"
import "./canvas/omni.css"
import "./canvas/import.css"
import App from "./App.tsx"
import { ErrorBoundary } from "@/components/ErrorBoundary"
import { savedMaterial } from "@/lib/omni"
import { TooltipProvider } from "@/components/ui/tooltip"

document.documentElement.dataset.omniGlass = savedMaterial()

const root = createRoot(document.getElementById("root")!)
// drawn once, in its own font: the file is local, and a slow one is not waited for past this
await Promise.race([Promise.all(["400", "500", "600"].map((w) => document.fonts.load(`${w} 13px "Geist Variable"`))), new Promise((done) => setTimeout(done, 200))])
root.render(
  <StrictMode>
    <TooltipProvider delayDuration={300}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </TooltipProvider>
  </StrictMode>
)
