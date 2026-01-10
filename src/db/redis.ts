import type { RedisOptions } from "bullmq";

const redisHost = process.env.REDIS_HOST ?? "localhost";
const redisPort = Number(process.env.REDIS_PORT ?? 6379);
const redisPassword = process.env.REDIS_PASSWORD;

export const redisConnection: RedisOptions = {
  host: redisHost,
  port: redisPort,
  password: redisPassword,
};

export const redisUrl = `redis://:${redisPassword}@${redisHost}:${redisPort}`;
