import { Effect } from "effect";

const SEVERITY = { TRACE: "Trace", DEBUG: "Debug", INFO: "Info", WARN: "Warn", ERROR: "Error", FATAL: "Fatal" } as const;

/** Logs a line another process wrote with the JSON logger again, at the level it had there. */
export const relayLog = (source: string, line: string): Effect.Effect<void> => {
  let entry: { level?: string; message?: unknown; cause?: string; annotations?: Record<string, unknown> } | null = null;
  try {
    entry = JSON.parse(line);
  } catch {}
  const level = SEVERITY[entry?.level as keyof typeof SEVERITY];
  // not one of ours: Node's own warnings and crash reports
  if (!entry || !level) return Effect.logWarning(line).pipe(Effect.annotateLogs({ source }));
  return Effect.logWithLevel(level)(entry.message).pipe(
    Effect.annotateLogs({ ...entry.annotations, ...(entry.cause ? { error: entry.cause } : {}), source }),
  );
};
