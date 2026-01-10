import { Worker, Job } from "bullmq";
import { redisConnection } from "./db/redis";
import { Harvester } from "./core/harvester";
import { AIService } from "./core/ai_service";
import { db } from "./db/connection";
import { sites } from "./db/schema";
import type { PipelineError, Result, SiteSnapshot } from "./domain/types";
import { err, ok } from "./domain/types";
import { AsyncPipeline } from "./core/pipeline";
import { container } from "./container";
import { logger } from "./core/logger";
import { synthesizeDesignDescription } from "./core/analysis";

const QUEUE_NAME = "capture-jobs";

const harvester = new Harvester();

const publisher = container.workerRedisPublisher;
publisher.connect();

type PipelineInput = { snapshot: SiteSnapshot };
type PipelineOutput = {
  snapshot: SiteSnapshot;
  designDescription: string;
  embedding: number[];
};

const notifyProgress = (jobId: string, type: string, payload: object) => {
  const channel = `job-progress:${jobId}`;
  const message = JSON.stringify({ type, payload });
  publisher.publish(channel, message);
};

const processor = async (job: Job) => {
  if (!job || !job.id) {
    logger.error("[Worker] Received a job without an ID. Aborting.");
    return;
  }
  const jobId = job.id;
  const childLogger = logger.child({ jobId, url: job.data.url });

  childLogger.info("[Worker] Processing job");
  notifyProgress(jobId, "STATUS", { message: "Capture process started..." });

  const captureResult = await harvester.capture(job.data.url);
  if (!captureResult.ok) {
    childLogger.error(
      { error: captureResult.error },
      "[Worker] Capture failed."
    );
    throw captureResult.error;
  }

  const pipelineResult = await AsyncPipeline.start<PipelineInput>({
    snapshot: captureResult.value,
  })
    .tap(async () =>
      notifyProgress(jobId, "STATUS", {
        message: "Synthesizing description...",
      })
    )
    .chain(generateDescriptionStep)
    .tap(async () =>
      notifyProgress(jobId, "STATUS", { message: "Generating AI embedding..." })
    )
    .chain(generateEmbeddingStep)
    .tap(async () =>
      notifyProgress(jobId, "STATUS", { message: "Persisting data..." })
    )
    .chain(persistDataStep)
    .execute();

  if (!pipelineResult.ok) {
    childLogger.error(
      { error: pipelineResult.error },
      "[Worker] Pipeline failed."
    );
    throw new Error(
      `PipelineError at stage ${pipelineResult.error.stage}: ${pipelineResult.error.message}`
    );
  }

  childLogger.info(
    { siteId: pipelineResult.value.siteId },
    "[Worker] Job completed successfully."
  );
  notifyProgress(job.id, "SUCCESS", { siteId: pipelineResult.value.siteId });
  return pipelineResult.value.siteId;
};

const worker = new Worker(QUEUE_NAME, processor, {
  connection: redisConnection,
  concurrency: 3,
  limiter: {
    max: 10,
    duration: 1000,
  },
});

worker.on("completed", (job: Job, returnvalue: any) => {
  logger.info(`[Worker] Job ${job.id} completed. Site ID: ${returnvalue}`);
});

worker.on("failed", (job: Job | undefined, error: Error) => {
  const logContext = { jobId: job?.id, attempts: job?.attemptsMade };
  logger.error(
    logContext,
    `[Worker] Job failed after all attempts: ${error.message}`
  );
  if (job?.id) {
    notifyProgress(job.id, "ERROR", {
      message: "Job failed after all retries.",
      details: error.message,
    });
  }
});

logger.info({ queueName: QUEUE_NAME }, "[Worker] Worker started.");

const generateDescriptionStep = async (
  input: PipelineInput
): Promise<
  Result<PipelineInput & { designDescription: string }, PipelineError>
> => {
  console.log(`[Worker] Step: Synthesizing description...`);
  const designDescription = synthesizeDesignDescription(
    input.snapshot.signals,
    input.snapshot.meta.title
  );
  return ok({ ...input, designDescription });
};

const generateEmbeddingStep = async (
  input: PipelineInput & { designDescription: string }
): Promise<Result<PipelineOutput, PipelineError>> => {
  try {
    console.log(`[Worker] Step: Generating AI embedding...`);
    const embedding = await AIService.generateEmbedding(
      input.designDescription
    );
    return ok({ ...input, embedding });
  } catch (error) {
    return err({
      stage: "EMBEDDING_GENERATION",
      message: "Failed to generate AI embedding.",
      retryable: true,
      cause: error,
    });
  }
};

const persistDataStep = async (
  input: PipelineOutput
): Promise<Result<{ siteId: string }, PipelineError>> => {
  try {
    console.log(`[Worker] Step: Persisting to database...`);
    await db.insert(sites).values({
      id: input.snapshot.id,
      url: input.snapshot.url,
      jsonData: {
        ...input.snapshot,
        designDescription: input.designDescription,
      },
      designDescription: input.designDescription,
      embedding: input.embedding,
    });
    return ok({ siteId: input.snapshot.id });
  } catch (error) {
    return err({
      stage: "PERSISTENCE",
      message: "Failed to insert data into the database.",
      retryable: false,
      cause: error,
    });
  }
};
