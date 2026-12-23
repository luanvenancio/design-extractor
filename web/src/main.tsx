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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TooltipProvider delayDuration={300}>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </TooltipProvider>
  </StrictMode>
)
