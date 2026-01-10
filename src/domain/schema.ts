import z from "zod";

const CaptureURLMessageSchema = z.object({
  type: z.literal("CAPTURE_URL"),

  url: z.url({ message: "Invalid URL format" }),
});

export const WebSocketMessageSchema = CaptureURLMessageSchema;

export const SearchRouteQuerySchema = z.object({
  q: z.string().min(1, { message: "Query 'q' cannot be empty" }),
});

export type WebSocketMessage = z.infer<typeof WebSocketMessageSchema>;
