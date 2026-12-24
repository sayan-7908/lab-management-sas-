import type { Language, SubmissionStatus } from "@prisma/client";
import { getEnv } from "@/env";
import { prisma } from "@/server/db/prisma";
import {
  Judge0Error,
  getJudge0Client,
  type Judge0Client,
  type Judge0ExecutionResult,
} from "@/server/judge0/client";
import { aggregateSubmissionVerdict } from "@/server/judge0/verdicts";
import { recalculateAssignmentGradeTx } from "@/server/services/grading/engine";
import { markLeaderboardDirty } from "@/server/services/leaderboards";
import { logger } from "@/server/observability/logger";

export interface ProcessJudgeSubmissionOptions {
  judge0?: Judge0Client;
  /** 1-based current BullMQ attempt number. */
  attempt?: number;
  maxAttempts?: number;
  now?: () => Date;
}

export interface ProcessJudgeSubmissionResult {
  submissionId: string;
  status: SubmissionStatus | null;
  skipped: boolean;
}

interface ExecutionCase {
  testCaseId: string | null;
  order: number;
  input: string;
  expectedOutput: string | null;
  isHidden: boolean;
}

interface StoredResult {
  testCaseId: string | null;
  order: number;
  verdict: SubmissionStatus;
  isHiddenSnapshot: boolean;
  executionTimeMs: number | null;
  memoryKb: number | null;
  stdout: string | null;
  stderr: string | null;
}

function maxNullable(values: Array<number | null>): number | null {
  const numbers = values.filter((value): value is number => value !== null);
  return numbers.length > 0 ? Math.max(...numbers) : null;
}

function firstNonEmpty(values: Array<string | null>): string | null {
  return values.find((value) => value !== null && value.length > 0) ?? null;
}

async function markSystemError(
  submissionId: string,
  totalTests: number | null,
  now: Date,
  internalMessage: string | null,
): Promise<SubmissionStatus | null> {
  const updated = await prisma.submission.updateMany({
    where: { id: submissionId, status: { in: ["PENDING", "RUNNING"] } },
    data: {
      status: "SYSTEM_ERROR",
      passedTests: totalTests === null ? null : 0,
      totalTests,
      compileOutput: null,
      stdout: null,
      stderr: internalMessage ? internalMessage.slice(0, 2_000) : null,
      completedAt: now,
    },
  });
  if (updated.count > 0) return "SYSTEM_ERROR";
  const current = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: { status: true },
  });
  return current?.status ?? null;
}

async function resetForRetry(submissionId: string): Promise<void> {
  await prisma.$transaction([
    prisma.submissionResult.deleteMany({ where: { submissionId } }),
    prisma.submission.updateMany({
      where: { id: submissionId, status: "RUNNING" },
      data: { status: "PENDING", judgeToken: null, startedAt: null },
    }),
  ]);
}

/**
 * Idempotently judges one submission. Jobs carry only the submission ID; test
 * inputs and expected outputs are loaded here on the worker side and never sent
 * to the student-facing app or stored in hidden result output columns.
 */
export async function processJudgeSubmission(
  submissionId: string,
  options: ProcessJudgeSubmissionOptions = {},
): Promise<ProcessJudgeSubmissionResult> {
  const env = getEnv();
  const judge0 = options.judge0 ?? getJudge0Client();
  const attempt = options.attempt ?? 1;
  const maxAttempts = options.maxAttempts ?? env.SUBMISSION_JOB_ATTEMPTS;
  const now = options.now ?? (() => new Date());

  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: {
      id: true,
      studentId: true,
      problemId: true,
      assignmentQuestionId: true,
      language: true,
      sourceCode: true,
      customInput: true,
      isRunOnly: true,
      status: true,
      problem: {
        select: {
          timeLimitMs: true,
          memoryLimitKb: true,
        },
      },
    },
  });
  if (!submission) {
    return { submissionId, status: null, skipped: true };
  }
  if (submission.status !== "PENDING") {
    // RUNNING may be another worker; terminal states must never be re-judged.
    return { submissionId, status: submission.status, skipped: true };
  }

  const claimed = await prisma.submission.updateMany({
    where: { id: submissionId, status: "PENDING" },
    data: { status: "RUNNING", startedAt: now() },
  });
  if (claimed.count === 0) {
    const current = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: { status: true },
    });
    return { submissionId, status: current?.status ?? null, skipped: true };
  }

  await prisma.submissionResult.deleteMany({ where: { submissionId } });

  let cases: ExecutionCase[];
  if (submission.isRunOnly && submission.customInput !== null) {
    cases = [
      {
        testCaseId: null,
        order: 1,
        input: submission.customInput,
        expectedOutput: null,
        isHidden: false,
      },
    ];
  } else {
    const testCases = await prisma.testCase.findMany({
      where: {
        problemId: submission.problemId,
        ...(submission.isRunOnly ? { isHidden: false } : {}),
      },
      orderBy: { order: "asc" },
      select: {
        id: true,
        order: true,
        input: true,
        expectedOutput: true,
        isHidden: true,
      },
    });
    cases = testCases.map((testCase) => ({
      testCaseId: testCase.id,
      order: testCase.order,
      input: testCase.input,
      expectedOutput: testCase.expectedOutput,
      isHidden: testCase.isHidden,
    }));
  }

  if (cases.length === 0) {
    const status = await markSystemError(
      submissionId,
      0,
      now(),
      "No test cases are available for this submission.",
    );
    return { submissionId, status, skipped: false };
  }

  const executed: Array<{ testCase: ExecutionCase; result: Judge0ExecutionResult }> = [];
  try {
    for (let index = 0; index < cases.length; index += 1) {
      const testCase = cases[index]!;
      const result = await judge0.execute({
        sourceCode: submission.sourceCode,
        language: submission.language as Language,
        stdin: testCase.input,
        expectedOutput: testCase.expectedOutput,
        timeLimitMs: submission.problem.timeLimitMs,
        memoryLimitKb: submission.problem.memoryLimitKb,
        submissionId,
        order: testCase.order,
      });
      if (result.verdict === "RUNNING") {
        throw new Judge0Error("Judge0 returned a non-terminal verdict.", {
          transient: true,
        });
      }
      executed.push({ testCase, result });

      if (result.verdict === "COMPILATION_ERROR") {
        // Compilation is identical for every case; record metadata for the
        // remaining cases without executing them.
        for (let remaining = index + 1; remaining < cases.length; remaining += 1) {
          const pendingCase = cases[remaining]!;
          executed.push({
            testCase: pendingCase,
            result: {
              token: null,
              statusId: 6,
              statusDescription: "Compilation Error",
              verdict: "COMPILATION_ERROR",
              stdout: null,
              stderr: null,
              compileOutput: result.compileOutput,
              executionTimeMs: null,
              memoryKb: null,
            },
          });
        }
        break;
      }
    }
  } catch (error) {
    const transient = !(error instanceof Judge0Error) || error.transient;
    const canRetry = transient && attempt < maxAttempts;
    if (canRetry) {
      await resetForRetry(submissionId);
      logger.warn("worker.judge_submission.retry", {
        submissionId,
        attempt,
        maxAttempts,
        error: error instanceof Error ? error.message : "unknown",
      });
      throw error;
    }

    const status = await markSystemError(
      submissionId,
      cases.length,
      now(),
      error instanceof Error ? error.message : "Judge execution failed.",
    );
    logger.error("worker.judge_submission.system_error", {
      submissionId,
      attempt,
      maxAttempts,
      error: error instanceof Error ? error.message : "unknown",
    });
    return { submissionId, status, skipped: false };
  }

  const verdict = aggregateSubmissionVerdict(
    executed.map((entry) => entry.result.verdict),
  );
  const passedTests = executed.filter(
    (entry) => entry.result.verdict === "ACCEPTED",
  ).length;
  const totalTests = executed.length;
  const completedAt = now();
  const compileOutput = firstNonEmpty(
    executed.map((entry) => entry.result.compileOutput),
  );
  const singleRunOutput =
    submission.isRunOnly && executed.length === 1 ? executed[0]!.result : null;

  const storedResults: StoredResult[] = executed.map((entry) => ({
    testCaseId: entry.testCase.testCaseId,
    order: entry.testCase.order,
    verdict: entry.result.verdict,
    isHiddenSnapshot: entry.testCase.isHidden,
    executionTimeMs: entry.result.executionTimeMs,
    memoryKb: entry.result.memoryKb,
    // Hidden output is discarded at write time as an extra safeguard.
    stdout: entry.testCase.isHidden ? null : entry.result.stdout,
    stderr: entry.testCase.isHidden ? null : entry.result.stderr,
  }));
  const judgeToken = firstNonEmpty(
    executed.map((entry) => entry.result.token),
  );

  const accepted = verdict === "ACCEPTED";
  try {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.submission.updateMany({
        where: { id: submissionId, status: "RUNNING" },
        data: {
          status: verdict,
          judgeToken,
          compileOutput,
          stdout: singleRunOutput?.stdout ?? null,
          stderr: singleRunOutput?.stderr ?? null,
          executionTimeMs: maxNullable(
            executed.map((entry) => entry.result.executionTimeMs),
          ),
          memoryKb: maxNullable(
            executed.map((entry) => entry.result.memoryKb),
          ),
          passedTests,
          totalTests,
          completedAt,
        },
      });
      if (updated.count === 0) {
        throw new Error("Submission is no longer in RUNNING state.");
      }

      await tx.submissionResult.createMany({
        data: storedResults.map((result) => ({
          submissionId,
          ...result,
        })),
      });

      if (
        !submission.isRunOnly &&
        submission.assignmentQuestionId !== null
      ) {
        const assignmentQuestion = await tx.assignmentQuestion.findUnique({
          where: { id: submission.assignmentQuestionId },
          select: { assignmentId: true },
        });
        if (assignmentQuestion) {
          await recalculateAssignmentGradeTx(
            tx,
            assignmentQuestion.assignmentId,
            submission.studentId,
            { now: completedAt },
          );
        }
      }

      if (!submission.isRunOnly) {
        await tx.studentProgress.upsert({
          where: {
            studentId_problemId: {
              studentId: submission.studentId,
              problemId: submission.problemId,
            },
          },
          create: {
            studentId: submission.studentId,
            problemId: submission.problemId,
            status: accepted ? "SOLVED" : "ATTEMPTED",
            attempts: 1,
            acceptedCount: accepted ? 1 : 0,
            bestSubmissionId: accepted ? submissionId : null,
            firstSolvedAt: accepted ? completedAt : null,
            lastAttemptedAt: completedAt,
          },
          update: {
            attempts: { increment: 1 },
            ...(accepted ? { acceptedCount: { increment: 1 } } : {}),
            lastAttemptedAt: completedAt,
          },
        });
        if (accepted) {
          await tx.studentProgress.updateMany({
            where: {
              studentId: submission.studentId,
              problemId: submission.problemId,
              firstSolvedAt: null,
            },
            data: { firstSolvedAt: completedAt },
          });
          await tx.studentProgress.update({
            where: {
              studentId_problemId: {
                studentId: submission.studentId,
                problemId: submission.problemId,
              },
            },
            data: {
              status: "SOLVED",
              bestSubmissionId: submissionId,
            },
          });
        }
      }
    });
  } catch (error) {
    logger.error("worker.judge_submission.persist_failed", {
      submissionId,
      error: error instanceof Error ? error.message : "unknown",
    });
    const status = await markSystemError(
      submissionId,
      totalTests,
      now(),
      "Failed to persist submission results.",
    );
    return { submissionId, status, skipped: false };
  }

  if (!submission.isRunOnly) {
    await markLeaderboardDirty();
  }
  return { submissionId, status: verdict, skipped: false };
}

/**
 * Marks submissions left in RUNNING beyond the configured threshold as
 * SYSTEM_ERROR. Returns the number of rows updated.
 */
export async function markStuckSubmissions(
  options: { now?: Date; timeoutMs?: number } = {},
): Promise<number> {
  const env = getEnv();
  const current = options.now ?? new Date();
  const timeoutMs = options.timeoutMs ?? env.SUBMISSION_STUCK_TIMEOUT_MS;
  const cutoff = new Date(current.getTime() - timeoutMs);
  const updated = await prisma.submission.updateMany({
    where: {
      status: "RUNNING",
      OR: [
        { startedAt: { lt: cutoff } },
        { startedAt: null, submittedAt: { lt: cutoff } },
      ],
    },
    data: {
      status: "SYSTEM_ERROR",
      passedTests: 0,
      compileOutput: null,
      stdout: null,
      stderr: null,
      completedAt: current,
    },
  });
  return updated.count;
}
