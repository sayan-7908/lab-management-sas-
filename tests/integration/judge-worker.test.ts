import type { SubmissionStatus } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/prisma";
import {
  Judge0Error,
  type Judge0Client,
  type Judge0ExecutionRequest,
  type Judge0ExecutionResult,
} from "@/server/judge0/client";
import { getStudentSubmissionDetail } from "@/server/services/student/submissions";
import {
  markStuckSubmissions,
  processJudgeSubmission,
} from "@/worker/jobs/judge-submission";
import { resetDatabase } from "../helpers/db";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  setupTeachingWorld,
} from "../helpers/teaching";

const OPEN_START = new Date("2026-12-01T00:00:00.000Z");
const OPEN_DUE = new Date("2027-01-15T18:00:00.000Z");

function judgeResult(
  overrides: Partial<Judge0ExecutionResult> = {},
): Judge0ExecutionResult {
  return {
    token: "tok-1",
    statusId: 3,
    statusDescription: "Accepted",
    verdict: "ACCEPTED",
    stdout: "visible-output",
    stderr: null,
    compileOutput: null,
    executionTimeMs: 12,
    memoryKb: 2048,
    ...overrides,
  };
}

function fakeJudge(
  handler: (
    request: Judge0ExecutionRequest,
    callIndex: number,
  ) => Judge0ExecutionResult | Promise<Judge0ExecutionResult>,
) {
  const execute = vi.fn(
    async (request: Judge0ExecutionRequest): Promise<Judge0ExecutionResult> => {
      return handler(request, execute.mock.calls.length - 1);
    },
  );
  const client: Judge0Client = { execute };
  return { client, execute };
}

async function setupWorkerWorld(options: { testCases?: boolean } = {}) {
  const world = await setupTeachingWorld();
  const student = await createStudentAccount({
    email: "worker-student@test.local",
    name: "Worker Student",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-4001",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: student.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const problem = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Worker Problem",
    slug: "worker-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    timeLimitMs: 1500,
    memoryLimitKb: 131_072,
    templates: [{ language: "PYTHON", starterCode: "print(input())" }],
    testCases:
      options.testCases === false
        ? []
        : [
            {
              input: "visible-in\n",
              expectedOutput: "visible-out\n",
              isHidden: false,
              order: 1,
            },
            {
              input: "hidden-in\n",
              expectedOutput: "hidden-out\n",
              isHidden: true,
              order: 2,
            },
          ],
  });
  const assignment = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Worker Assignment",
    status: "PUBLISHED",
    startAt: OPEN_START,
    dueAt: OPEN_DUE,
    batchIds: [world.batch.id],
    questions: [{ problemId: problem.id, points: 25, order: 1 }],
  });
  return { world, student, problem, assignment };
}

async function createSubmission(options: {
  studentId: string;
  problemId: string;
  assignmentQuestionId?: string | null;
  labId?: string | null;
  isRunOnly?: boolean;
  customInput?: string | null;
  language?: "PYTHON" | "CPP" | "JAVA" | "C" | "JAVASCRIPT";
  status?: SubmissionStatus;
  startedAt?: Date | null;
  submittedAt?: Date;
  sourceCode?: string;
}) {
  return prisma.submission.create({
    data: {
      studentId: options.studentId,
      problemId: options.problemId,
      assignmentQuestionId: options.assignmentQuestionId ?? null,
      labId: options.labId ?? null,
      language: options.language ?? "PYTHON",
      sourceCode: options.sourceCode ?? "print(input())",
      customInput: options.customInput ?? null,
      isRunOnly: options.isRunOnly ?? false,
      status: options.status ?? "PENDING",
      startedAt: options.startedAt ?? null,
      submittedAt: options.submittedAt ?? options.startedAt ?? new Date(),
    },
  });
}

describe("judge submission worker", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("judges graded submissions, discards hidden output at write time, and is idempotent", async () => {
    const { student, problem, assignment } = await setupWorkerWorld();
    const submission = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      assignmentQuestionId: assignment.questions[0]!.id,
      labId: assignment.labId,
      submittedAt: new Date("2026-12-20T10:00:00.000Z"),
    });
    const completedAt = new Date("2026-12-20T11:00:00.000Z");
    const { client, execute } = fakeJudge((request) => {
      if (request.order === 1) {
        return judgeResult({
          token: "tok-visible",
          stdout: "visible-stdout",
          stderr: "visible-stderr",
          executionTimeMs: 10,
          memoryKb: 1024,
        });
      }
      return judgeResult({
        token: "tok-hidden",
        stdout: "HIDDEN-LEAK-STDOUT",
        stderr: "HIDDEN-LEAK-STDERR",
        executionTimeMs: 30,
        memoryKb: 4096,
      });
    });

    const result = await processJudgeSubmission(submission.id, {
      judge0: client,
      now: () => completedAt,
    });
    expect(result).toEqual({
      submissionId: submission.id,
      status: "ACCEPTED",
      skipped: false,
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0]![0]).toMatchObject({
      sourceCode: "print(input())",
      language: "PYTHON",
      stdin: "visible-in\n",
      expectedOutput: "visible-out\n",
      timeLimitMs: 1500,
      memoryLimitKb: 131_072,
      submissionId: submission.id,
      order: 1,
    });
    expect(execute.mock.calls[1]![0]).toMatchObject({
      stdin: "hidden-in\n",
      expectedOutput: "hidden-out\n",
      order: 2,
    });

    const stored = await prisma.submission.findUniqueOrThrow({
      where: { id: submission.id },
      include: { results: { orderBy: { order: "asc" } } },
    });
    expect(stored).toMatchObject({
      status: "ACCEPTED",
      passedTests: 2,
      totalTests: 2,
      executionTimeMs: 30,
      memoryKb: 4096,
      judgeToken: "tok-visible",
      startedAt: expect.any(Date),
      completedAt,
      stdout: null,
      stderr: null,
    });
    expect(stored.results).toHaveLength(2);
    expect(stored.results[0]).toMatchObject({
      order: 1,
      verdict: "ACCEPTED",
      isHiddenSnapshot: false,
      stdout: "visible-stdout",
      stderr: "visible-stderr",
      executionTimeMs: 10,
      memoryKb: 1024,
    });
    expect(stored.results[1]).toMatchObject({
      order: 2,
      verdict: "ACCEPTED",
      isHiddenSnapshot: true,
      stdout: null,
      stderr: null,
      executionTimeMs: 30,
      memoryKb: 4096,
    });

    const progress = await prisma.studentProgress.findUniqueOrThrow({
      where: {
        studentId_problemId: {
          studentId: student.student.id,
          problemId: problem.id,
        },
      },
    });
    expect(progress).toMatchObject({
      status: "SOLVED",
      attempts: 1,
      acceptedCount: 1,
      bestSubmissionId: submission.id,
      firstSolvedAt: completedAt,
      lastAttemptedAt: completedAt,
    });

    const detail = await getStudentSubmissionDetail(student.user.id, submission.id);
    expect(detail.results[1]).toEqual({
      order: 2,
      verdict: "ACCEPTED",
      executionTimeMs: 30,
      memoryKb: 4096,
    });
    const detailJson = JSON.stringify(detail);
    expect(detailJson).not.toContain("hidden-in");
    expect(detailJson).not.toContain("hidden-out");
    expect(detailJson).not.toContain("HIDDEN-LEAK-STDOUT");
    expect(detailJson).not.toContain("HIDDEN-LEAK-STDERR");

    // Duplicate job processing is a no-op.
    const duplicate = await processJudgeSubmission(submission.id, { judge0: client });
    expect(duplicate).toEqual({
      submissionId: submission.id,
      status: "ACCEPTED",
      skipped: true,
    });
    expect(execute).toHaveBeenCalledTimes(2);
    const progressAfterDuplicate = await prisma.studentProgress.findUniqueOrThrow({
      where: {
        studentId_problemId: {
          studentId: student.student.id,
          problemId: problem.id,
        },
      },
    });
    expect(progressAfterDuplicate.attempts).toBe(1);
    expect(await prisma.submissionResult.count({ where: { submissionId: submission.id } })).toBe(
      2,
    );
  });

  it("updates progress reliably across wrong answers and repeated accepts", async () => {
    const { student, problem, assignment } = await setupWorkerWorld();
    const makeSubmission = (submittedAt: Date) =>
      createSubmission({
        studentId: student.student.id,
        problemId: problem.id,
        assignmentQuestionId: assignment.questions[0]!.id,
        labId: assignment.labId,
        submittedAt,
      });

    const firstWrong = await makeSubmission(new Date("2026-12-20T08:00:00.000Z"));
    const wrongJudge = fakeJudge((request) =>
      request.order === 1
        ? judgeResult({ stdout: "visible-output" })
        : judgeResult({
            statusId: 4,
            statusDescription: "Wrong Answer",
            verdict: "WRONG_ANSWER",
            stdout: "wrong",
          }),
    );
    const t1 = new Date("2026-12-20T09:00:00.000Z");
    expect(
      (
        await processJudgeSubmission(firstWrong.id, {
          judge0: wrongJudge.client,
          now: () => t1,
        })
      ).status,
    ).toBe("WRONG_ANSWER");
    let progress = await prisma.studentProgress.findUniqueOrThrow({
      where: {
        studentId_problemId: {
          studentId: student.student.id,
          problemId: problem.id,
        },
      },
    });
    expect(progress).toMatchObject({
      status: "ATTEMPTED",
      attempts: 1,
      acceptedCount: 0,
      firstSolvedAt: null,
      bestSubmissionId: null,
      lastAttemptedAt: t1,
    });

    const firstAccepted = await makeSubmission(new Date("2026-12-20T09:30:00.000Z"));
    const t2 = new Date("2026-12-20T10:00:00.000Z");
    expect(
      (
        await processJudgeSubmission(firstAccepted.id, {
          judge0: fakeJudge(() => judgeResult()).client,
          now: () => t2,
        })
      ).status,
    ).toBe("ACCEPTED");
    progress = await prisma.studentProgress.findUniqueOrThrow({
      where: {
        studentId_problemId: {
          studentId: student.student.id,
          problemId: problem.id,
        },
      },
    });
    expect(progress).toMatchObject({
      status: "SOLVED",
      attempts: 2,
      acceptedCount: 1,
      firstSolvedAt: t2,
      bestSubmissionId: firstAccepted.id,
      lastAttemptedAt: t2,
    });

    // A later failed attempt increments attempts but keeps SOLVED.
    const laterWrong = await makeSubmission(new Date("2026-12-20T10:15:00.000Z"));
    await processJudgeSubmission(laterWrong.id, {
      judge0: fakeJudge((request) =>
        request.order === 1
          ? judgeResult()
          : judgeResult({ verdict: "RUNTIME_ERROR", statusId: 11 }),
      ).client,
      now: () => new Date("2026-12-20T10:30:00.000Z"),
    });
    progress = await prisma.studentProgress.findUniqueOrThrow({
      where: {
        studentId_problemId: {
          studentId: student.student.id,
          problemId: problem.id,
        },
      },
    });
    expect(progress).toMatchObject({
      status: "SOLVED",
      attempts: 3,
      acceptedCount: 1,
      firstSolvedAt: t2,
    });

    const secondAccepted = await makeSubmission(new Date("2026-12-20T10:45:00.000Z"));
    const t3 = new Date("2026-12-20T11:00:00.000Z");
    await processJudgeSubmission(secondAccepted.id, {
      judge0: fakeJudge(() => judgeResult()).client,
      now: () => t3,
    });
    progress = await prisma.studentProgress.findUniqueOrThrow({
      where: {
        studentId_problemId: {
          studentId: student.student.id,
          problemId: problem.id,
        },
      },
    });
    expect(progress).toMatchObject({
      status: "SOLVED",
      attempts: 4,
      acceptedCount: 2,
      firstSolvedAt: t2,
      lastAttemptedAt: t3,
    });
  });

  it("keeps run-only executions out of progress and supports sample or custom input runs", async () => {
    const { student, problem } = await setupWorkerWorld();
    const sampleRun = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      isRunOnly: true,
    });
    const sampleJudge = fakeJudge(() =>
      judgeResult({ stdout: "run-visible-stdout", stderr: "run-visible-stderr" }),
    );
    const sampleResult = await processJudgeSubmission(sampleRun.id, {
      judge0: sampleJudge.client,
    });
    expect(sampleResult.status).toBe("ACCEPTED");
    expect(sampleJudge.execute).toHaveBeenCalledTimes(1);
    expect(sampleJudge.execute.mock.calls[0]![0]).toMatchObject({
      stdin: "visible-in\n",
      expectedOutput: "visible-out\n",
      order: 1,
    });
    const storedSampleRun = await prisma.submission.findUniqueOrThrow({
      where: { id: sampleRun.id },
      include: { results: true },
    });
    expect(storedSampleRun).toMatchObject({
      status: "ACCEPTED",
      passedTests: 1,
      totalTests: 1,
      stdout: "run-visible-stdout",
      stderr: "run-visible-stderr",
    });
    expect(storedSampleRun.results).toHaveLength(1);
    expect(storedSampleRun.results[0]).toMatchObject({
      testCaseId: problem.testCases.find((testCase) => !testCase.isHidden)!.id,
      isHiddenSnapshot: false,
    });

    const customRun = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      isRunOnly: true,
      customInput: "custom-input\n",
    });
    const customJudge = fakeJudge(() =>
      judgeResult({ stdout: "custom-stdout", stderr: "custom-stderr" }),
    );
    const customResult = await processJudgeSubmission(customRun.id, {
      judge0: customJudge.client,
    });
    expect(customResult.status).toBe("ACCEPTED");
    expect(customJudge.execute).toHaveBeenCalledTimes(1);
    expect(customJudge.execute.mock.calls[0]![0]).toMatchObject({
      stdin: "custom-input\n",
      expectedOutput: null,
    });
    const storedCustomRun = await prisma.submission.findUniqueOrThrow({
      where: { id: customRun.id },
      include: { results: true },
    });
    expect(storedCustomRun).toMatchObject({
      status: "ACCEPTED",
      customInput: "custom-input\n",
      stdout: "custom-stdout",
      stderr: "custom-stderr",
      passedTests: 1,
      totalTests: 1,
    });
    expect(storedCustomRun.results).toHaveLength(1);
    expect(storedCustomRun.results[0]).toMatchObject({
      testCaseId: null,
      order: 1,
      isHiddenSnapshot: false,
      stdout: "custom-stdout",
    });

    const runDetail = await getStudentSubmissionDetail(student.user.id, customRun.id);
    expect(runDetail).toMatchObject({
      isRunOnly: true,
      customInput: "custom-input\n",
      stdout: "custom-stdout",
      stderr: "custom-stderr",
    });

    expect(
      await prisma.studentProgress.count({ where: { studentId: student.student.id } }),
    ).toBe(0);
  });

  it("short-circuits compilation errors across all cases and records them", async () => {
    const { student, problem } = await setupWorkerWorld();
    // Add a third test case to verify short-circuiting across multiple remaining cases.
    await prisma.testCase.create({
      data: {
        problemId: problem.id,
        input: "third-in\n",
        expectedOutput: "third-out\n",
        isHidden: true,
        order: 3,
      },
    });
    const submission = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      language: "CPP",
      sourceCode: "int main( {",
    });
    const { client, execute } = fakeJudge(() =>
      judgeResult({
        statusId: 6,
        statusDescription: "Compilation Error",
        verdict: "COMPILATION_ERROR",
        stdout: null,
        stderr: null,
        compileOutput: "main.cpp:1: error: expected ')'",
        executionTimeMs: null,
        memoryKb: null,
      }),
    );
    const result = await processJudgeSubmission(submission.id, { judge0: client });
    expect(result.status).toBe("COMPILATION_ERROR");
    expect(execute).toHaveBeenCalledTimes(1);

    const stored = await prisma.submission.findUniqueOrThrow({
      where: { id: submission.id },
      include: { results: { orderBy: { order: "asc" } } },
    });
    expect(stored).toMatchObject({
      status: "COMPILATION_ERROR",
      passedTests: 0,
      totalTests: 3,
      compileOutput: "main.cpp:1: error: expected ')'",
    });
    expect(stored.results).toHaveLength(3);
    for (const [index, resultRow] of stored.results.entries()) {
      expect(resultRow).toMatchObject({
        order: index + 1,
        verdict: "COMPILATION_ERROR",
        executionTimeMs: null,
        memoryKb: null,
        stdout: null,
      });
    }
    const progress = await prisma.studentProgress.findUniqueOrThrow({
      where: {
        studentId_problemId: {
          studentId: student.student.id,
          problemId: problem.id,
        },
      },
    });
    expect(progress).toMatchObject({ status: "ATTEMPTED", attempts: 1, acceptedCount: 0 });
  });

  it("records runtime, time-limit, and memory-limit verdicts without leaking hidden outputs", async () => {
    const { student, problem } = await setupWorkerWorld();
    const verdictCases: Array<{
      verdict: "RUNTIME_ERROR" | "TIME_LIMIT_EXCEEDED" | "MEMORY_LIMIT_EXCEEDED";
      statusId: number;
      description: string;
      executionTimeMs: number | null;
      memoryKb: number | null;
    }> = [
      {
        verdict: "RUNTIME_ERROR",
        statusId: 11,
        description: "Runtime Error (NZEC)",
        executionTimeMs: 8,
        memoryKb: 1024,
      },
      {
        verdict: "TIME_LIMIT_EXCEEDED",
        statusId: 5,
        description: "Time Limit Exceeded",
        executionTimeMs: 1500,
        memoryKb: 2048,
      },
      {
        verdict: "MEMORY_LIMIT_EXCEEDED",
        statusId: 5,
        description: "Memory Limit Exceeded",
        executionTimeMs: 12,
        memoryKb: 131_072,
      },
    ];
    const submittedAt = new Date("2026-12-20T12:00:00.000Z");
    const completedAt = new Date("2026-12-20T12:05:00.000Z");

    for (const entry of verdictCases) {
      const submission = await createSubmission({
        studentId: student.student.id,
        problemId: problem.id,
        submittedAt,
      });
      const hiddenStdout = `HIDDEN-STDOUT-${entry.verdict}`;
      const hiddenStderr = `HIDDEN-STDERR-${entry.verdict}`;
      const { client, execute } = fakeJudge((request) =>
        request.order === 1
          ? judgeResult({
              stdout: "visible-ok",
              executionTimeMs: 1,
              memoryKb: 512,
            })
          : judgeResult({
              statusId: entry.statusId,
              statusDescription: entry.description,
              verdict: entry.verdict,
              stdout: hiddenStdout,
              stderr: hiddenStderr,
              executionTimeMs: entry.executionTimeMs,
              memoryKb: entry.memoryKb,
            }),
      );

      const processed = await processJudgeSubmission(submission.id, {
        judge0: client,
        now: () => completedAt,
      });
      expect(processed.status).toBe(entry.verdict);
      expect(execute).toHaveBeenCalledTimes(2);

      const stored = await prisma.submission.findUniqueOrThrow({
        where: { id: submission.id },
        include: { results: { orderBy: { order: "asc" } } },
      });
      expect(stored).toMatchObject({
        status: entry.verdict,
        passedTests: 1,
        totalTests: 2,
        stdout: null,
        stderr: null,
        executionTimeMs: entry.executionTimeMs,
        memoryKb: entry.memoryKb,
        completedAt,
      });
      expect(stored.results[1]).toMatchObject({
        order: 2,
        verdict: entry.verdict,
        isHiddenSnapshot: true,
        stdout: null,
        stderr: null,
      });

      const detail = await getStudentSubmissionDetail(student.user.id, submission.id);
      const detailJson = JSON.stringify(detail);
      expect(detailJson).not.toContain(hiddenStdout);
      expect(detailJson).not.toContain(hiddenStderr);
      expect(detailJson).not.toContain("hidden-in");
      expect(detailJson).not.toContain("hidden-out");
      expect(detail.results[1]).toEqual({
        order: 2,
        verdict: entry.verdict,
        executionTimeMs: entry.executionTimeMs,
        memoryKb: entry.memoryKb,
      });
    }

    const progress = await prisma.studentProgress.findUniqueOrThrow({
      where: {
        studentId_problemId: {
          studentId: student.student.id,
          problemId: problem.id,
        },
      },
    });
    expect(progress).toMatchObject({
      status: "ATTEMPTED",
      attempts: verdictCases.length,
      acceptedCount: 0,
      firstSolvedAt: null,
    });
  });

  it("retries transient Judge0 failures with reset state and marks final/permanent failures", async () => {
    const { student, problem } = await setupWorkerWorld();
    const retried = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
    });

    // Stale result rows from an earlier partial attempt must be cleared on reset.
    await prisma.submissionResult.create({
      data: {
        submissionId: retried.id,
        order: 1,
        verdict: "ACCEPTED",
        isHiddenSnapshot: false,
      },
    });
    const failingJudge = fakeJudge(() => {
      throw new Judge0Error("Judge0 is unreachable.", { transient: true });
    });
    await expect(
      processJudgeSubmission(retried.id, {
        judge0: failingJudge.client,
        attempt: 1,
        maxAttempts: 3,
      }),
    ).rejects.toBeInstanceOf(Judge0Error);
    let row = await prisma.submission.findUniqueOrThrow({ where: { id: retried.id } });
    expect(row).toMatchObject({
      status: "PENDING",
      judgeToken: null,
      startedAt: null,
      completedAt: null,
    });
    expect(
      await prisma.submissionResult.count({ where: { submissionId: retried.id } }),
    ).toBe(0);

    // Attempt 2 succeeds.
    const successJudge = fakeJudge(() => judgeResult());
    const success = await processJudgeSubmission(retried.id, {
      judge0: successJudge.client,
      attempt: 2,
      maxAttempts: 3,
    });
    expect(success.status).toBe("ACCEPTED");
    row = await prisma.submission.findUniqueOrThrow({ where: { id: retried.id } });
    expect(row.status).toBe("ACCEPTED");

    // Final transient attempt becomes SYSTEM_ERROR.
    const finalTransient = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
    });
    const finalResult = await processJudgeSubmission(finalTransient.id, {
      judge0: fakeJudge(() => {
        throw new Judge0Error("timeout", { transient: true });
      }).client,
      attempt: 3,
      maxAttempts: 3,
    });
    expect(finalResult.status).toBe("SYSTEM_ERROR");
    const finalRow = await prisma.submission.findUniqueOrThrow({
      where: { id: finalTransient.id },
    });
    expect(finalRow).toMatchObject({
      status: "SYSTEM_ERROR",
      passedTests: 0,
      totalTests: 2,
      stdout: null,
      compileOutput: null,
      completedAt: expect.any(Date),
    });
    expect(finalRow.stderr).toContain("timeout");

    // Non-transient failure does not retry, even on attempt 1.
    const permanent = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
    });
    const permanentResult = await processJudgeSubmission(permanent.id, {
      judge0: fakeJudge(() => {
        throw new Judge0Error("bad request", { transient: false, statusCode: 400 });
      }).client,
      attempt: 1,
      maxAttempts: 3,
    });
    expect(permanentResult.status).toBe("SYSTEM_ERROR");
    expect(
      (await prisma.submission.findUniqueOrThrow({ where: { id: permanent.id } })).status,
    ).toBe("SYSTEM_ERROR");

    // Internal failure details are hidden from the student DTO.
    const detail = await getStudentSubmissionDetail(student.user.id, permanent.id);
    expect(detail).toMatchObject({
      status: "SYSTEM_ERROR",
      compileOutput: null,
      stdout: null,
      stderr: null,
    });

    // The accepted retry still produced exactly one progress attempt.
    const progress = await prisma.studentProgress.findUniqueOrThrow({
      where: {
        studentId_problemId: {
          studentId: student.student.id,
          problemId: problem.id,
        },
      },
    });
    expect(progress).toMatchObject({
      status: "SOLVED",
      attempts: 1,
      acceptedCount: 1,
    });
  });

  it("marks submissions with no tests as SYSTEM_ERROR and skips missing or running jobs", async () => {
    const { student, problem } = await setupWorkerWorld({ testCases: false });
    const noTests = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
    });
    const { client, execute } = fakeJudge(() => judgeResult());
    const noTestsResult = await processJudgeSubmission(noTests.id, { judge0: client });
    expect(noTestsResult.status).toBe("SYSTEM_ERROR");
    expect(execute).not.toHaveBeenCalled();
    expect(
      await prisma.submission.findUniqueOrThrow({ where: { id: noTests.id } }),
    ).toMatchObject({
      status: "SYSTEM_ERROR",
      passedTests: 0,
      totalTests: 0,
      stderr: "No test cases are available for this submission.",
    });

    const missing = await processJudgeSubmission(
      "00000000-0000-4000-8000-000000000000",
      { judge0: client },
    );
    expect(missing).toEqual({
      submissionId: "00000000-0000-4000-8000-000000000000",
      status: null,
      skipped: true,
    });

    const running = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      status: "RUNNING",
      startedAt: new Date(),
    });
    const runningResult = await processJudgeSubmission(running.id, { judge0: client });
    expect(runningResult).toEqual({
      submissionId: running.id,
      status: "RUNNING",
      skipped: true,
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("reaps stale RUNNING submissions without touching fresh or pending rows", async () => {
    const { student, problem } = await setupWorkerWorld({ testCases: false });
    const now = new Date("2026-12-20T12:00:00.000Z");
    const oldStarted = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      status: "RUNNING",
      startedAt: new Date(now.getTime() - 120_000),
    });
    const oldSubmittedNullStarted = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      status: "RUNNING",
      startedAt: null,
      submittedAt: new Date(now.getTime() - 120_000),
    });
    const freshRunning = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      status: "RUNNING",
      startedAt: new Date(now.getTime() - 10_000),
    });
    const oldPending = await createSubmission({
      studentId: student.student.id,
      problemId: problem.id,
      status: "PENDING",
      submittedAt: new Date(now.getTime() - 120_000),
    });

    const count = await markStuckSubmissions({ now, timeoutMs: 60_000 });
    expect(count).toBe(2);

    for (const id of [oldStarted.id, oldSubmittedNullStarted.id]) {
      expect(await prisma.submission.findUniqueOrThrow({ where: { id } })).toMatchObject({
        status: "SYSTEM_ERROR",
        passedTests: 0,
        compileOutput: null,
        stdout: null,
        stderr: null,
        completedAt: now,
      });
    }
    expect(
      (await prisma.submission.findUniqueOrThrow({ where: { id: freshRunning.id } })).status,
    ).toBe("RUNNING");
    expect(
      (await prisma.submission.findUniqueOrThrow({ where: { id: oldPending.id } })).status,
    ).toBe("PENDING");

    // Re-running the sweep is idempotent.
    expect(await markStuckSubmissions({ now, timeoutMs: 60_000 })).toBe(0);
  });
});
