import pino from "pino";
import type { ILogger } from "@core/domain/ports";

export class PinoLoggerAdapter implements ILogger {
  private readonly logger;

  constructor() {
    // plain JSON lines: pretty printing is a separate dependency the project does not carry
    this.logger = pino({ level: process.env.LOG_LEVEL || "info" });
  }

  info(message: string, context?: object): void {
    this.logger.info(context ?? {}, message);
  }

  error(message: string, context?: object): void {
    this.logger.error(context ?? {}, message);
  }

  debug(message: string, context?: object): void {
    this.logger.debug(context ?? {}, message);
  }

  warn(message: string, context?: object): void {
    this.logger.warn(context ?? {}, message);
  }
}

export const logger = new PinoLoggerAdapter();
