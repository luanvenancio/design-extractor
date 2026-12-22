/**
 * How the app's processes report what they do. Logs are Effect logs, written as
 * one JSON object per line and also recorded as events on the current span.
 * Spans and metrics are recorded by the code and held in memory.
 *
 * Nothing is exported yet. To export over OTLP, merge the layers of
 * `effect/observability` (OtlpTracer, OtlpMetrics, OtlpLogger, given a
 * serialization and an HTTP client) here; no other file has to change. Give
 * OtlpLogger `mergeWithExisting: true`, and the capture runner its own service name.
 */
import { Layer, Logger, References, type LogLevel } from "effect";

export type Level = "debug" | "info" | "warn" | "error";

const LEVELS: Record<Level, LogLevel.LogLevel> = { debug: "Debug", info: "Info", warn: "Warn", error: "Error" };

export interface ObservabilityOptions {
  readonly level?: Level;
  /** For a process whose stdout carries something else. */
  readonly stderr?: boolean;
  /** Where log lines go instead of the console; for tests. */
  readonly logger?: Logger.Logger<unknown, void>;
}

export const observability = (options: ObservabilityOptions = {}): Layer.Layer<never> => {
  const write = options.stderr ? Logger.withConsoleError : Logger.withConsoleLog;
  return Layer.mergeAll(
    Logger.layer([options.logger ?? write(Logger.formatJson), Logger.tracerLogger]),
    Layer.succeed(References.MinimumLogLevel, LEVELS[options.level ?? "info"]),
  );
};
