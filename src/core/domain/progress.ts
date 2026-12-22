/** What a running capture reports. Frames are small JPEGs of the page being visited, base64. */
export type CaptureProgress =
  | { readonly stage: "loading" }
  | { readonly stage: "loaded"; readonly httpStatus: number | null }
  | { readonly stage: "scrolling"; readonly y: number; readonly pageHeight: number }
  | { readonly stage: "extracting" }
  | { readonly stage: "screenshot" }
  | { readonly stage: "saving" }
  | { readonly stage: "reading" }
  | { readonly stage: "frame"; readonly data: string };

export type ProgressSink = (progress: CaptureProgress) => void;
