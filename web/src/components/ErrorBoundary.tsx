// A rendering error anywhere would otherwise leave a blank page, with nothing to say or press.
import { Component, type ReactNode } from "react"

import { Button } from "@/components/ui/button"

export class ErrorBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <div role="alert" className="grid h-full place-content-center justify-items-center gap-3 p-6 text-center">
        <h1 className="text-xl font-medium tracking-tight">Something broke</h1>
        <p className="max-w-sm text-muted-foreground">Your library is not affected. Reloading the page usually fixes it.</p>
        <Button size="sm" onClick={() => location.reload()}>
          Reload
        </Button>
      </div>
    )
  }
}
