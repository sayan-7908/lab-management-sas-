import { Worker } from "bullmq";
import { getEnv } from "@/env";
import { prisma } from "@/server/db/prisma";
import { logger } from "@/server/observability/logger";
import { createWorkerHealthServer } from "@/worker/health";
import {
  createQueueConnection,
  JUDGE_SUBMISSION_JOB_NAME,
  type JudgeSubmissionJobData,
} from "@/server/queue/submissions";
import {
  markStuckSubmissions,
  processJudgeSubmission,
} from "@/worker/jobs/judge-submission";
import { rebuildLeaderboardSnapshots } from "@/server/services/leaderboards";
import { runNotificationJobs } from "@/server/services/notifications";

async function main(): Promise<void> {
  const env = getEnv();
  const connection = createQueueConnection("college-code-hub-worker");

  const worker = new Worker<JudgeSubmissionJobData>(
    env.SUBMISSION_QUEUE_NAME,
    async (job) => {
      if (
        job.name !== JUDGE_SUBMISSION_JOB_NAME ||
        typeof job.data?.submissionId !== "string" ||
        job.data.submissionId.length === 0
      ) {
        throw new Error("Invalid judge submission job payload.");
      }
      return processJudgeSubmission(job.data.submissionId, {
        attempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? env.SUBMISSION_JOB_ATTEMPTS,
      });
    },
    {
      connection,
      prefix: env.SUBMISSION_QUEUE_PREFIX,
      concurrency: env.SUBMISSION_WORKER_CONCURRENCY,
    },
  );

  worker.on("completed", (job, result: { status?: string | null; skipped?: boolean }) => {
    logger.info("worker.job_completed", {
      jobId: job.id,
      submissionId: job.data.submissionId,
      status: result?.status ?? null,
      skipped: result?.skipped ?? false,
    });
  });
  worker.on("failed", (job, error) => {
    logger.warn("worker.job_failed", {
      jobId: job?.id,
      submissionId: job?.data.submissionId,
      attempt: job ? job.attemptsMade : null,
      error: error.message,
    });
  });
  worker.on("error", (error) => {
    logger.error("worker.error", { error: error.message });
  });

  let shuttingDown = false;
  const healthState = {
    startedAt: Date.now(),
    queueName: env.SUBMISSION_QUEUE_NAME,
    queuePrefix: env.SUBMISSION_QUEUE_PREFIX,
    concurrency: env.SUBMISSION_WORKER_CONCURRENCY,
    isShuttingDown: () => shuttingDown,
  };
  const healthServer = createWorkerHealthServer(healthState);
  healthServer.on("error", (error) => {
    logger.error("worker.health_server_error", {
      error: error instanceof Error ? error.message : "unknown",
    });
  });
  healthServer.listen(env.WORKER_HEALTH_PORT, "127.0.0.1", () => {
    logger.info("worker.health_listening", {
      host: "127.0.0.1",
      port: env.WORKER_HEALTH_PORT,
    });
  });

  const sweep = async () => {
    try {
      const count = await markStuckSubmissions();
      if (count > 0) {
        logger.warn("worker.stuck_submissions_reaped", { count });
      }
    } catch (error) {
      logger.error("worker.stuck_sweep_failed", {
        error: error instanceof Error ? error.message : "unknown",
      });
    }
  };
  await sweep();
  const sweepTimer = setInterval(
    () => void sweep(),
    env.SUBMISSION_SWEEP_INTERVAL_MS,
  );
  sweepTimer.unref();

  let leaderboardRebuilding = false;
  let notificationDispatchRunning = false;
  const runLeaderboardRebuild = async () => {
    if (leaderboardRebuilding) return;
    leaderboardRebuilding = true;
    try {
      const summary = await rebuildLeaderboardSnapshots();
      logger.info("worker.leaderboard_snapshots_rebuilt", {
        scopes: summary.scopes,
        periods: summary.periods,
        snapshots: summary.snapshots,
        periodKeys: summary.periodKeys,
      });
    } catch (error) {
      logger.error("worker.leaderboard_rebuild_failed", {
        error: error instanceof Error ? error.message : "unknown",
      });
    } finally {
      leaderboardRebuilding = false;
    }
  };

  const runNotificationDispatch = async () => {
    if (notificationDispatchRunning) return;
    notificationDispatchRunning = true;
    try {
      const result = await runNotificationJobs();
      if (
        result.announcementNotifications > 0 ||
        result.deadlineNotifications > 0
      ) {
        logger.info("worker.notifications_dispatched", result);
      }
    } catch (error) {
      logger.error("worker.notification_dispatch_failed", {
        error: error instanceof Error ? error.message : "unknown",
      });
    } finally {
      notificationDispatchRunning = false;
    }
  };

  await runLeaderboardRebuild();
  await runNotificationDispatch();
  const leaderboardTimer = setInterval(
    () => void runLeaderboardRebuild(),
    env.LEADERBOARD_REBUILD_INTERVAL_MS,
  );
  leaderboardTimer.unref();
  const notificationTimer = setInterval(
    () => void runNotificationDispatch(),
    env.NOTIFICATION_JOB_INTERVAL_MS,
  );
  notificationTimer.unref();

  logger.info("worker.started", {
    queue: env.SUBMISSION_QUEUE_NAME,
    prefix: env.SUBMISSION_QUEUE_PREFIX,
    concurrency: env.SUBMISSION_WORKER_CONCURRENCY,
    leaderboardRebuildIntervalMs: env.LEADERBOARD_REBUILD_INTERVAL_MS,
    notificationJobIntervalMs: env.NOTIFICATION_JOB_INTERVAL_MS,
  });

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("worker.shutting_down", { signal });
    clearInterval(sweepTimer);
    clearInterval(leaderboardTimer);
    clearInterval(notificationTimer);
    await new Promise<void>((resolve) => {
      healthServer.close(() => resolve());
      // Close idle keep-alive probes promptly so shutdown cannot hang.
      healthServer.closeAllConnections?.();
    });
    try {
      await worker.close();
    } catch {
      // Best effort during process shutdown.
    }
    try {
      await connection.quit();
    } catch {
      connection.disconnect();
    }
    await prisma.$disconnect();
  };

  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  logger.error("worker.start_failed", {
    error: error instanceof Error ? error.message : "unknown",
  });
  process.exitCode = 1;
});
