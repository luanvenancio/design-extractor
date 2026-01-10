import { Queue } from "bullmq";
import { createClient } from "redis";
import { redisConnection, redisUrl } from "./db/redis";
import { NotificationService } from "./services/notification-service";
import { SiteRepository } from "./db/repositories/site-repository";
import { SearchService } from "./services/search-service";

const captureQueue = new Queue("capture-jobs", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 1000,
    },
    removeOnComplete: true,
    removeOnFail: 1000,
  },
});

const mainRedisClient = createClient({
  url: redisUrl,
});

const notificationService = new NotificationService(mainRedisClient);
const siteRepository = new SiteRepository();
const searchService = new SearchService({ siteRepository });

export const container = {
  captureQueue,
  notificationService,
  workerRedisPublisher: mainRedisClient.duplicate(),
  searchService,
};

export type MainRedisClient = typeof mainRedisClient;
