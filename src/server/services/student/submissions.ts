import type { Prisma, SubmissionStatus } from "@prisma/client";
import { getEnv } from "@/env";
import {
  AppError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from "@/server/api/errors";
import { logger } from "@/server/observability/logger";
import { prisma } from "@/server/db/prisma";
import { enqueueJudgeSubmission } from "@/server/queue/submissions";
import type { RateLimiter } from "@/server/rate-limit";
import { getRateLimiter } from "@/server/rate-limit";
import { resolveStudentAccess } from "@/server/services/student/access";
import { markLeaderboardDirty } from "@/server/services/leaderboards";
import {
  evaluateSubmissionPermission,
  resolveProblemForSubmission,
  validateSourceCodeForStudent,
} from "@/server/services/student/workspace";
import type {
  StudentRunInput,
  StudentSubmitInput,
  StudentSubmissionListQuery,
} from "@/lib/validations/submissions";

export interface SubmissionServiceDependencies {
  rateLimiter?: RateLimiter;
  enqueue?: (submissionId: string) => Promise<void>;
  now?: () => Date;
}

const submissionDetailSelect = {
  id: true,
  studentId: true,
  problemId: true,
  assignmentQuestionId: true,
  labId: true,
  language: true,
  sourceCode: true,
  customInput: true,
  isRunOnly: true,
  status: true,
  compileOutput: true,
  stdout: true,
  stderr: true,
  executionTimeMs: true,
  memoryKb: true,
  passedTests: true,
  totalTests: true,
  submittedAt: true,
  completedAt: true,
  problem: {
    select: { id: true, slug: true, title: true, difficulty: true },
  },
  assignmentQuestion: {
    select: {
      id: true,
      order: true,
      points: true,
      assignment: {
        select: { id: true, title: true, dueAt: true },
      },
    },
  },
  results: {
    orderBy: { order: "asc" },
    select: {
      id: true,
      testCaseId: true,
      order: true,
      verdict: true,
      isHiddenSnapshot: true,
      executionTimeMs: true,
      memoryKb: true,
      stdout: true,
      stderr: true,
    },
  },
} satisfies Prisma.SubmissionSelect;

type SubmissionDetailRecord = Prisma.SubmissionGetPayload<{
  select: typeof submissionDetailSelect;
}>;

const submissionListSelect = {
  id: true,
  language: true,
  isRunOnly: true,
  status: true,
  submittedAt: true,
  completedAt: true,
  executionTimeMs: true,
  memoryKb: true,
  passedTests: true,
  totalTests: true,
  problem: {
    select: { id: true, slug: true, title: true, difficulty: true },
  },
  assignmentQuestion: {
    select: {
      id: true,
      order: true,
      points: true,
      assignment: { select: { id: true, title: true, dueAt: true } },
    },
  },
} satisfies Prisma.SubmissionSelect;

type SubmissionListRecord = Prisma.SubmissionGetPayload<{
  select: typeof submissionListSelect;
}>;

export function mapSubmissionDetailForStudent(record: SubmissionDetailRecord) {
  const isRunOnly = record.isRunOnly;
  const includeTopLevelOutput =
    isRunOnly && record.status !== "SYSTEM_ERROR";
  return {
    id: record.id,
    problem: record.problem,
    assignment: record.assignmentQuestion
      ? {
          id: record.assignmentQuestion.assignment.id,
          title: record.assignmentQuestion.assignment.title,
          dueAt: record.assignmentQuestion.assignment.dueAt,
          questionId: record.assignmentQuestion.id,
          order: record.assignmentQuestion.order,
          points: record.assignmentQuestion.points,
        }
      : null,
    language: record.language,
    isRunOnly,
    status: record.status,
    submittedAt: record.submittedAt,
    completedAt: record.completedAt,
    executionTimeMs: record.executionTimeMs,
    memoryKb: record.memoryKb,
    passedTests: record.passedTests,
    totalTests: record.totalTests,
    compileOutput:
      record.status === "SYSTEM_ERROR" ? null : (record.compileOutput ?? null),
    customInput: isRunOnly ? record.customInput : null,
    stdout: includeTopLevelOutput ? record.stdout : null,
    stderr: includeTopLevelOutput ? record.stderr : null,
    sourceCode: record.sourceCode,
    results: record.results.map((result) => {
      // Hidden results expose only order, verdict, time, and memory metadata.
      if (result.isHiddenSnapshot) {
        return {
          order: result.order,
          verdict: result.verdict,
          executionTimeMs: result.executionTimeMs,
          memoryKb: result.memoryKb,
        };
      }
      return {
        order: result.order,
        verdict: result.verdict,
        executionTimeMs: result.executionTimeMs,
        memoryKb: result.memoryKb,
        testCaseId: result.testCaseId,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    }),
  };
}

function mapSubmissionListItem(record: SubmissionListRecord) {
  return {
    id: record.id,
    problem: record.problem,
    assignment: record.assignmentQuestion
      ? {
          id: record.assignmentQuestion.assignment.id,
          title: record.assignmentQuestion.assignment.title,
          dueAt: record.assignmentQuestion.assignment.dueAt,
          questionId: record.assignmentQuestion.id,
          order: record.assignmentQuestion.order,
          points: record.assignmentQuestion.points,
        }
      : null,
    language: record.language,
    isRunOnly: record.isRunOnly,
    status: record.status,
    submittedAt: record.submittedAt,
    completedAt: record.completedAt,
    executionTimeMs: record.executionTimeMs,
    memoryKb: record.memoryKb,
    passedTests: record.passedTests,
    totalTests: record.totalTests,
  };
}

export type StudentSubmissionDetail = ReturnType<typeof mapSubmissionDetailForStudent>;
export type StudentSubmissionListItem = ReturnType<typeof mapSubmissionListItem>;

async function createStudentExecution(
  userId: string,
  input: StudentRunInput | StudentSubmitInput,
  isRunOnly: boolean,
  deps: SubmissionServiceDependencies,
): Promise<StudentSubmissionDetail> {
  const env = getEnv();
  const now = deps.now ?? (() => new Date());
  const currentTime = now();

  await validateSourceCodeForStudent(input.sourceCode, {
    maxSourceChars: env.SUBMISSION_MAX_SOURCE_CHARS,
  });

  const rawCustomInput =
    isRunOnly && "customInput" in input ? (input.customInput ?? null) : null;
  const customInput =
    rawCustomInput !== null && rawCustomInput !== undefined
      ? rawCustomInput
      : null;
  if (
    customInput !== null &&
    customInput.length > env.SUBMISSION_MAX_CUSTOM_INPUT_CHARS
  ) {
    throw new ValidationError(
      `Custom input must be ${env.SUBMISSION_MAX_CUSTOM_INPUT_CHARS} characters or fewer.`,
      [
        {
          path: "customInput",
          message: `Custom input must be ${env.SUBMISSION_MAX_CUSTOM_INPUT_CHARS} characters or fewer`,
        },
      ],
    );
  }

  const limiter = deps.rateLimiter ?? getRateLimiter();
  const limit = isRunOnly
    ? env.SUBMISSION_RUN_RATE_LIMIT
    : env.SUBMISSION_SUBMIT_RATE_LIMIT;
  const windowSeconds = isRunOnly
    ? env.SUBMISSION_RUN_RATE_WINDOW_SECONDS
    : env.SUBMISSION_SUBMIT_RATE_WINDOW_SECONDS;
  const rate = await limiter.consume(
    `submission:${isRunOnly ? "run" : "submit"}:user:${userId}`,
    limit,
    windowSeconds,
  );
  if (!rate.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((rate.resetAt.getTime() - Date.now()) / 1000),
    );
    throw new RateLimitError(retryAfterSeconds);
  }

  const target = await resolveProblemForSubmission(
    userId,
    input.problemId,
    input.assignmentId ?? null,
    currentTime,
  );

  const permission = evaluateSubmissionPermission(target.context, currentTime);
  const allowed = isRunOnly ? permission.canRun : permission.canSubmit;
  if (!allowed) {
    throw new AppError(
      409,
      permission.code ?? "ASSIGNMENT_CLOSED",
      permission.reason ?? "This assignment is not accepting submissions.",
    );
  }

  const created = await prisma.submission.create({
    data: {
      studentId: target.studentId,
      problemId: target.problem.id,
      assignmentQuestionId: target.context?.question.id ?? null,
      labId: target.context?.assignment.labId ?? null,
      language: input.language,
      sourceCode: input.sourceCode,
      customInput,
      isRunOnly,
      status: "PENDING",
      submittedAt: currentTime,
    },
    select: submissionDetailSelect,
  });
  if (!isRunOnly) {
    await markLeaderboardDirty();
  }

  const enqueue = deps.enqueue ?? enqueueJudgeSubmission;
  try {
    await enqueue(created.id);
  } catch (error) {
    await prisma.submission.updateMany({
      where: { id: created.id, status: "PENDING" },
      data: {
        status: "SYSTEM_ERROR",
        completedAt: now(),
        stderr: "The judging queue is currently unavailable.",
      },
    });
    logger.error("submission.enqueue_failed", {
      submissionId: created.id,
      error: error instanceof Error ? error.message : "unknown",
    });
    throw new AppError(
      503,
      "SUBMISSION_QUEUE_UNAVAILABLE",
      "The judging service is temporarily unavailable. Please try again in a moment.",
    );
  }

  return mapSubmissionDetailForStudent(created);
}

/** Creates a run-only execution. Never affects progress, grades, or leaderboards. */
export async function createStudentRun(
  userId: string,
  input: StudentRunInput,
  deps: SubmissionServiceDependencies = {},
): Promise<StudentSubmissionDetail> {
  return createStudentExecution(userId, input, true, deps);
}

/** Creates a graded submission. Only ACCEPTED updates solved progress. */
export async function createStudentSubmission(
  userId: string,
  input: StudentSubmitInput,
  deps: SubmissionServiceDependencies = {},
): Promise<StudentSubmissionDetail> {
  return createStudentExecution(userId, input, false, deps);
}

export async function listStudentSubmissions(
  userId: string,
  query: StudentSubmissionListQuery,
) {
  const access = await resolveStudentAccess(userId);
  const where: Prisma.SubmissionWhereInput = {
    studentId: access.student.id,
    ...(query.kind === "submissions"
      ? { isRunOnly: false }
      : query.kind === "runs"
        ? { isRunOnly: true }
        : {}),
    ...(query.status ? { status: query.status } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.submission.findMany({
      where,
      orderBy: { submittedAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: submissionListSelect,
    }),
    prisma.submission.count({ where }),
  ]);
  return {
    items: rows.map(mapSubmissionListItem),
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getStudentSubmissionDetail(
  userId: string,
  submissionId: string,
): Promise<StudentSubmissionDetail> {
  const access = await resolveStudentAccess(userId);
  const record = await prisma.submission.findFirst({
    where: { id: submissionId, studentId: access.student.id },
    select: submissionDetailSelect,
  });
  if (!record) {
    throw new NotFoundError("Submission not found.");
  }
  return mapSubmissionDetailForStudent(record);
}

export function isTerminalSubmissionStatus(status: SubmissionStatus): boolean {
  return status !== "PENDING" && status !== "RUNNING";
}
