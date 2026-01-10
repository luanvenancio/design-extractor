import pino from "pino";

const isDevelopment = process.env.NODE_ENV === "development";

const loggerConfig = {
  level: isDevelopment ? "debug" : "info",
};

export const logger = pino(loggerConfig);
