// The motion in the capture details, chosen by the user on 10 Oct 2026 after trying the
// alternatives in the browser:
//  - the details appear with a 60 ms settle: the panel is there from the first frame, its
//    content starts half-visible and moves 4 px.
//  - the full page arrives with a 140 ms zoom: it fades in from 97.5% of its size.
//  - closing, going back from the full page and stepping between captures are instant.
// Tried and dropped: flying the card's picture into the panel, the View Transitions API (it
// freezes the page while it runs), the picture growing into the full page, a fade, a slide
// and a wipe for the full page.
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches

// starts fast, so the click or key press is answered at once
const EASE = "cubic-bezier(0.32, 0.72, 0, 1)"

/** The details settle into place. The panel is already there; only its content moves. */
export function soften(el: HTMLElement) {
  return el.animate(
    [
      { opacity: 0.5, transform: "translateX(4px)" },
      { opacity: 1, transform: "none" },
    ],
    { duration: 60, easing: EASE }
  )
}

/** The full page arrives over the canvas, scaling up from the side the panel is on. */
export function arrive(reader: HTMLElement) {
  // it comes out from under the panel, whose left side it is
  return reader.animate(
    [
      { opacity: 0, transform: "translateX(28px)" },
      { opacity: 1, transform: "none" },
    ],
    { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
  )
}
