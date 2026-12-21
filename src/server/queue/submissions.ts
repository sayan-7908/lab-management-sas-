import { Queue } from "bullmq";
import Redis from "ioredis";
import { getEnv } from "@/env";
import { logger } from "@/server/observability/logger";

export const JUDGE_SUBMISSION_JOB_NAME = "judge-submission";

export interface JudgeSubmissionJobData {
  /** BullMQ payloads contain only the submission ID, never source code or tests. */
  submissionId: string;
}

type QueueConnection = Redis;

let queueConnection: QueueConnection | undefined;
let submissionQueue: Queue<JudgeSubmissionJobData> | undefined;

interface GlobalQueueState {
  queueConnection?: QueueConnection;
  submissionQueue?: Queue<JudgeSubmissionJobData>;
}

const globalForQueue = globalThis as unknown as {
  __collegeCodeHubQueue?: GlobalQueueState;
};

function state(): GlobalQueueState {
  if (!globalForQueue.__collegeCodeHubQueue) {
    globalForQueue.__collegeCodeHubQueue = {};
  }
  return globalForQueue.__collegeCodeHubQueue;
}

/** Creates a dedicated BullMQ Redis connection (requires maxRetriesPerRequest: null). */
export function createQueueConnection(name = "college-code-hub-queue"): Redis {
  const env = getEnv();
  const connection = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    enableReadyCheck: false,
    connectTimeout: 3_000,
    maxRetriesPerRequest: null,
    retryStrategy(times) {
      return Math.min(times * 250, 5_000);
    },
    connectionName: name,
  });
  connection.on("error", (error: Error) => {
    logger.warn("queue.redis_connection_error", { error: error.message });
  });
  return connection;
}

export function getSubmissionQueue(): Queue<JudgeSubmissionJobData> {
  const existing = state().submissionQueue;
  if (existing) return existing;
  if (submissionQueue) return submissionQueue;

  const env = getEnv();
  const connection = state().queueConnection ?? createQueueConnection();
  state().queueConnection = connection;
  queueConnection = connection;

  const queue = new Queue<JudgeSubmissionJobData>(env.SUBMISSION_QUEUE_NAME, {
    connection,
    prefix: env.SUBMISSION_QUEUE_PREFIX,
    defaultJobOptions: {
      attempts: env.SUBMISSION_JOB_ATTEMPTS,
      backoff: { type: "exponential", delay: env.SUBMISSION_JOB_BACKOFF_MS },
      removeOnComplete: { age: 3_600, count: 1_000 },
      removeOnFail: { age: 86_400, count: 1_000 },
    },
  });
  queue.on("error", (error: Error) => {
    logger.warn("queue.error", { error: error.message });
  });
  state().submissionQueue = queue;
  submissionQueue = queue;
  return queue;
}

/**
 * Enqueues an idempotent judging job. The submission ID doubles as the BullMQ
 * job ID so duplicate enqueue calls cannot create duplicate jobs.
 */
export async function enqueueJudgeSubmission(submissionId: string): Promise<void> {
  const env = getEnv();
  const queue = getSubmissionQueue();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      queue.add(
        JUDGE_SUBMISSION_JOB_NAME,
        { submissionId },
        { jobId: submissionId },
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Timed out while enqueueing submission job.")),
          env.SUBMISSION_ENQUEUE_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function closeSubmissionQueue(): Promise<void> {
  const currentQueue = state().submissionQueue ?? submissionQueue;
  const currentConnection = state().queueConnection ?? queueConnection;
  state().submissionQueue = undefined;
  state().queueConnection = undefined;
  submissionQueue = undefined;
  queueConnection = undefined;

  if (currentQueue) {
    try {
      await currentQueue.close();
    } catch {
      // Ignore close failures during shutdown/tests.
    }
  }
  if (currentConnection) {
    try {
      await currentConnection.quit();
    } catch {
      currentConnection.disconnect();
    }
  }
}

/** Test helper to reset the cached queue between tests. */
export async function resetSubmissionQueueForTests(): Promise<void> {
  await closeSubmissionQueue();
}
