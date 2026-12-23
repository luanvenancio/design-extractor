// PROTOTYPE, throwaway. What the set surfaces and Send to AI share, so they look like one thing.
import type { ReactNode } from "react"

import { DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

/** Icon buttons are round and quiet, like the pause control in the bar's import row. */
export const ROUND_BTN = "rounded-full text-muted-foreground hover:bg-white/10 hover:text-foreground"

/** A dialog's top: a round sign, what it is, and one line about it. */
export function DialogTop({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <DialogHeader className="flex-row items-center gap-3 px-2 pt-1 pr-10">
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full border border-input text-muted-foreground [&_svg]:size-4">
        {icon}
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <DialogTitle className="text-base leading-tight font-semibold tracking-tight">{title}</DialogTitle>
        <DialogDescription className="truncate text-[13px]">{children}</DialogDescription>
      </div>
    </DialogHeader>
  )
}

/** The app's scroll bar, on a box that grows with its content up to a height. */
export const SCROLL = "[&>[data-slot=scroll-area-viewport]>div]:block!"
