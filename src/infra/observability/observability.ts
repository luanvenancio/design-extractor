/**
 * How the app's processes report what they do. Logs are Effect logs, written as
 * one JSON object per line and also recorded as events on the current span.
 *
 * `observability` only prints logs; spans and metrics stay in memory.
 * `startObservability` also sends them over OTLP when given an endpoint.
 */
import { Effect, Exit, Layer, Logger, References, Scope, type LogLevel } from "effect";
import { FetchHttpClient } from "effect/http";
import { Otlp, OtlpSerialization, OtlpTracer } from "effect/observability";

export type Level = "debug" | "info" | "warn" | "error";

const LEVELS: Record<Level, LogLevel.LogLevel> = { debug: "Debug", info: "Info", warn: "Warn", error: "Error" };
/** Short, so stopping does not hang on a viewer that is gone. */
const FLUSH_WAIT = "2 seconds";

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

export interface ExportOptions extends ObservabilityOptions {
  /** The OTLP/HTTP address, such as http://localhost:4318. Nothing is sent without it. */
  readonly endpoint?: string | undefined;
  readonly serviceName: string;
  /** "traces" for a process whose logs and metrics reach the viewer some other way. */
  readonly signals?: "all" | "traces";
}

export interface Observability {
  /** Provide this wherever effects run; every use shares the same exporters. */
  readonly layer: Layer.Layer<never>;
  /** Sends what is still waiting. Call it last. */
  readonly shutdown: () => Promise<void>;
}

export const startObservability = (options: ExportOptions): Observability => {
  const base = observability(options);
  const { endpoint, serviceName } = options;
  if (!endpoint) return { layer: base, shutdown: async () => {} };

  const resource = { serviceName };
  const exporting =
    options.signals === "traces"
      ? OtlpTracer.layer({ url: `${endpoint.replace(/\/$/, "")}/v1/traces`, resource, shutdownTimeout: FLUSH_WAIT }).pipe(
          Layer.provide(OtlpSerialization.layerProtobuf),
        )
      : Otlp.layerProtobuf({ baseUrl: endpoint, resource, loggerMergeWithExisting: true, shutdownTimeout: FLUSH_WAIT });

  // built once and handed out as a ready context: providing the layers again would start more exporters
  const scope = Scope.makeUnsafe();
  const context = Effect.runSync(
    Layer.buildWithScope(exporting.pipe(Layer.provide(FetchHttpClient.layer), Layer.provideMerge(base)), scope),
  );
  return {
    layer: Layer.succeedContext(context) as Layer.Layer<never>,
    shutdown: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
};
