// The few values every part of the details panel shares, so the care put into one reaches all.
export const ring = "outline-none focus-visible:ring-2 focus-visible:ring-ring"
/** A 1 px inner outline, so a dark picture keeps its edge on the dark panel. */
export const edge = "outline-1 -outline-offset-1 outline-white/10"
/** Answers the press at once. */
export const press = "transition-transform duration-[140ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.96] motion-reduce:transition-none"
/** Anything floating on the screenshot. */
export const float = "border border-transparent bg-[rgba(20,20,20,0.9)] shadow-[0_0_0_1px_rgba(255,255,255,0.14),0_4px_16px_rgba(0,0,0,0.4)]"
export const small = "text-xs text-muted-foreground"
/** The theme's scrollbar, there only while something is scrolling. */
export const scrolls = { type: "scroll", scrollHideDelay: 500 } as const
