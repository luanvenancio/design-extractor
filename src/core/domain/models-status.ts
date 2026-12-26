/** Where the search models are, as the app shows it. Words can be searched in every one of these. */
export type ModelsStatus =
  /** being downloaded; bytes */
  | { readonly at: "getting"; readonly done: number; readonly total: number }
  /** the download gave up; asking again carries on from here */
  | { readonly at: "stopped"; readonly done: number; readonly total: number }
  /** here, and going through the captures saved before them; captures */
  | { readonly at: "reading"; readonly done: number; readonly total: number }
  | { readonly at: "ready" };
