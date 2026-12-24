import type { ReactNode } from "react"
import { CircleAlert } from "lucide-react"

import { ring } from "./ui"

/** What is off, in one sentence, with what to do about it. */
export function Notice({ children, action, onAction }: { children: ReactNode; action?: string | undefined; onAction?: () => void }) {
  return (
    <div role="status" className="flex items-start gap-2 text-[13px] leading-5">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 text-pretty">{children}</p>
      {action && (
        <button onClick={onAction} className={`shrink-0 rounded underline decoration-border underline-offset-4 hover:decoration-foreground ${ring}`}>
          {action}
        </button>
      )}
    </div>
  )
}
