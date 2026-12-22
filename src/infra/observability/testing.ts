import { Logger } from "effect";
import { observability } from "./observability";

export type LogLine = ReturnType<(typeof Logger.formatStructured)["log"]>;

/** A layer that keeps log lines instead of printing them. */
export const recordLogs = () => {
  const lines: LogLine[] = [];
  const logger = Logger.map(Logger.formatStructured, (line) => void lines.push(line));
  return { lines, layer: observability({ level: "debug", logger }) };
};
