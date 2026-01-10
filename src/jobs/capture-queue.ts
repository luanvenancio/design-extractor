import { Queue } from "bullmq";
import { redisConnection } from "../db/redis";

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

export { captureQueue };
