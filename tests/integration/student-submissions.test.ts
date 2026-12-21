import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/prisma";
import { createMemoryRateLimiter, type RateLimiter } from "@/server/rate-limit";
import {
  createStudentRun,
  createStudentSubmission,
  getStudentSubmissionDetail,
  listStudentSubmissions,
} from "@/server/services/student/submissions";
import { createTestUser, resetDatabase } from "../helpers/db";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  expectAppError,
  setupTeachingWorld,
} from "../helpers/teaching";

const OPEN_START = new Date("2026-12-01T00:00:00.000Z");
const OPEN_DUE = new Date("2027-01-15T18:00:00.000Z");
const PAST_START = new Date("2026-01-01T00:00:00.000Z");
const PAST_DUE = new Date("2026-02-01T18:00:00.000Z");

async function setupSubmissionWorld() {
  const world = await setupTeachingWorld();
  const student = await createStudentAccount({
    email: "submission-student@test.local",
    name: "Submission Student",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-3001",
  });
  const otherStudent = await createStudentAccount({
    email: "other-submission-student@test.local",
    name: "Other Student",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-3002",
  });
  for (const account of [student, otherStudent]) {
    await enrollStudentInLab({
      labId: world.lab.id,
      studentId: account.student.id,
      batchId: world.batch.id,
      academicSessionId: world.session.id,
    });
  }
  const problem = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Submission Problem",
    slug: "submission-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    templates: [{ language: "PYTHON", starterCode: "print(1)" }],
    testCases: [
      { input: "1\n", expectedOutput: "1\n", isHidden: false, order: 1 },
      { input: "hidden-in\n", expectedOutput: "hidden-out\n", isHidden: true, order: 2 },
    ],
  });
  const assignment = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Submission Assignment",
    status: "PUBLISHED",
    startAt: OPEN_START,
    dueAt: OPEN_DUE,
    batchIds: [world.batch.id],
    questions: [{ problemId: problem.id, points: 40, order: 1 }],
  });
  return { world, student, otherStudent, problem, assignment };
}

describe("student submission services", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("creates queued run and graded submissions with separate rate limits and assignment context", async () => {
    const { world, student, problem, assignment } = await setupSubmissionWorld();
    const enqueued: string[] = [];
    const limiter = createMemoryRateLimiter();
    const deps = {
      rateLimiter: limiter,
      enqueue: async (submissionId: string) => {
        enqueued.push(submissionId);
      },
    };

    const run = await createStudentRun(
      student.user.id,
      {
        problemId: problem.id,
        assignmentId: assignment.id,
        language: "PYTHON",
        sourceCode: "print('run')",
        customInput: "custom\n",
      },
      deps,
    );
    expect(run).toMatchObject({
      status: "PENDING",
      isRunOnly: true,
      language: "PYTHON",
      customInput: "custom\n",
      stdout: null,
      stderr: null,
      passedTests: null,
      totalTests: null,
      problem: { id: problem.id },
      assignment: {
        id: assignment.id,
        order: 1,
        points: 40,
      },
      results: [],
    });
    expect(run.assignment?.questionId).toBe(assignment.questions[0]!.id);
    expect(enqueued).toEqual([run.id]);
    const runRow = await prisma.submission.findUniqueOrThrow({ where: { id: run.id } });
    expect(runRow).toMatchObject({
      studentId: student.student.id,
      problemId: problem.id,
      assignmentQuestionId: assignment.questions[0]!.id,
      labId: world.lab.id,
      isRunOnly: true,
      status: "PENDING",
      customInput: "custom\n",
    });

    const submit = await createStudentSubmission(
      student.user.id,
      {
        problemId: problem.id,
        assignmentId: assignment.id,
        language: "CPP",
        sourceCode: "int main() { return 0; }",
      },
      deps,
    );
    expect(submit).toMatchObject({
      status: "PENDING",
      isRunOnly: false,
      language: "CPP",
      customInput: null,
      results: [],
    });
    expect(enqueued).toEqual([run.id, submit.id]);
    const submitRow = await prisma.submission.findUniqueOrThrow({ where: { id: submit.id } });
    expect(submitRow).toMatchObject({
      isRunOnly: false,
      customInput: null,
      assignmentQuestionId: assignment.questions[0]!.id,
      labId: world.lab.id,
    });

    // Separate run and submit rate-limit windows are consumed.
    const runSubmit = await createStudentSubmission(
      student.user.id,
      {
        problemId: problem.id,
        assignmentId: assignment.id,
        language: "PYTHON",
        sourceCode: "print(1)",
      },
      deps,
    );
    expect(runSubmit.status).toBe("PENDING");
    expect(enqueued).toHaveLength(3);

    await prisma.studentProgress.create({
      data: {
        studentId: student.student.id,
        problemId: problem.id,
        status: "SOLVED",
        attempts: 1,
        acceptedCount: 1,
        firstSolvedAt: new Date(),
        lastAttemptedAt: new Date(),
      },
    });
    await prisma.submission.update({
      where: { id: submit.id },
      data: { status: "ACCEPTED", completedAt: new Date(), passedTests: 2, totalTests: 2 },
    });

    const all = await listStudentSubmissions(student.user.id, {
      page: 1,
      pageSize: 20,
      kind: "all",
    });
    expect(all.meta.total).toBe(3);
    expect(all.items.every((item) => item.problem.id === problem.id)).toBe(true);

    const runs = await listStudentSubmissions(student.user.id, {
      page: 1,
      pageSize: 20,
      kind: "runs",
    });
    expect(runs.items).toHaveLength(1);
    expect(runs.items[0]!.isRunOnly).toBe(true);

    const graded = await listStudentSubmissions(student.user.id, {
      page: 1,
      pageSize: 20,
      kind: "submissions",
    });
    expect(graded.items).toHaveLength(2);
    expect(graded.items.some((item) => item.isRunOnly)).toBe(false);

    const accepted = await listStudentSubmissions(student.user.id, {
      page: 1,
      pageSize: 20,
      kind: "all",
      status: "ACCEPTED",
    });
    expect(accepted.items.map((item) => item.id)).toEqual([submit.id]);

    const paged = await listStudentSubmissions(student.user.id, {
      page: 2,
      pageSize: 2,
      kind: "all",
    });
    expect(paged.items).toHaveLength(1);
    expect(paged.meta).toMatchObject({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
  });

  it("enforces rate limits, assignment windows, source limits, and queue failure handling", async () => {
    const { student, otherStudent, problem, assignment } = await setupSubmissionWorld();
    const enqueue = vi.fn(async () => undefined);

    // Validation happens before consuming rate limit.
    const consumeSpy = vi.fn();
    const spyLimiter = {
      consume: consumeSpy,
    } as unknown as RateLimiter;
    await expectAppError(
      createStudentRun(
        student.user.id,
        {
          problemId: problem.id,
          assignmentId: assignment.id,
          language: "PYTHON",
          sourceCode: "   ",
        },
        { rateLimiter: spyLimiter, enqueue },
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    expect(consumeSpy).not.toHaveBeenCalled();

    // Denied rate limit throws 429 with retry-after metadata.
    const deniedLimiter = {
      consume: vi.fn(async () => ({
        allowed: false,
        limit: 1,
        remaining: 0,
        resetAt: new Date(Date.now() + 4_500),
      })),
    } as unknown as RateLimiter;
    const rateError = await expectAppError(
      createStudentSubmission(
        student.user.id,
        {
          problemId: problem.id,
          assignmentId: assignment.id,
          language: "PYTHON",
          sourceCode: "print(1)",
        },
        { rateLimiter: deniedLimiter, enqueue },
      ),
      { statusCode: 429, code: "RATE_LIMITED" },
    );
    expect(rateError.details).toEqual({
      retryAfterSeconds: expect.any(Number),
    });
    expect(enqueue).not.toHaveBeenCalled();
    expect(
      await prisma.submission.count({ where: { studentId: student.student.id } }),
    ).toBe(0);

    // Rate-limit keys are per kind and per user.
    const limiter = createMemoryRateLimiter();
    const first = await limiter.consume(
      `submission:submit:user:${student.user.id}`,
      1,
      60,
    );
    expect(first.allowed).toBe(true);
    const second = await limiter.consume(
      `submission:submit:user:${student.user.id}`,
      1,
      60,
    );
    expect(second.allowed).toBe(false);
    const runKey = await limiter.consume(
      `submission:run:user:${student.user.id}`,
      1,
      60,
    );
    expect(runKey.allowed).toBe(true);

    // Upcoming assignment blocks submissions with 409.
    const upcoming = await createAssignmentFixture({
      labId: assignment.labId,
      createdById: assignment.createdById,
      title: "Upcoming Submission Assignment",
      status: "PUBLISHED",
      startAt: new Date("2027-06-01T00:00:00.000Z"),
      dueAt: new Date("2027-07-01T18:00:00.000Z"),
      batchIds: assignment.batches.map((entry) => entry.batchId),
      questions: [{ problemId: problem.id, points: 10 }],
    });
    await expectAppError(
      createStudentSubmission(
        student.user.id,
        {
          problemId: problem.id,
          assignmentId: upcoming.id,
          language: "PYTHON",
          sourceCode: "print(1)",
        },
        { rateLimiter: createMemoryRateLimiter(), enqueue },
      ),
      { statusCode: 409, code: "ASSIGNMENT_NOT_OPEN" },
    );

    // Closed assignment blocks unless late submission is allowed.
    const closed = await createAssignmentFixture({
      labId: assignment.labId,
      createdById: assignment.createdById,
      title: "Closed Submission Assignment",
      status: "PUBLISHED",
      startAt: PAST_START,
      dueAt: PAST_DUE,
      batchIds: assignment.batches.map((entry) => entry.batchId),
      questions: [{ problemId: problem.id, points: 10 }],
    });
    await expectAppError(
      createStudentRun(
        student.user.id,
        {
          problemId: problem.id,
          assignmentId: closed.id,
          language: "PYTHON",
          sourceCode: "print(1)",
        },
        { rateLimiter: createMemoryRateLimiter(), enqueue },
      ),
      { statusCode: 409, code: "ASSIGNMENT_CLOSED" },
    );
    await prisma.assignment.update({
      where: { id: closed.id },
      data: { allowLateSubmission: true, latePenaltyPercent: 20 },
    });
    const lateSubmission = await createStudentSubmission(
      student.user.id,
      {
        problemId: problem.id,
        assignmentId: closed.id,
        language: "PYTHON",
        sourceCode: "print(1)",
      },
      { rateLimiter: createMemoryRateLimiter(), enqueue },
    );
    expect(lateSubmission.status).toBe("PENDING");
    expect(lateSubmission.assignment?.id).toBe(closed.id);

    // Student cannot submit under another assignment that doesn't contain the problem.
    const wrongAssignmentProblem = await createProblemFixture({
      labId: assignment.labId,
      createdById: assignment.createdById,
      title: "Another Problem",
      status: "PUBLISHED",
      visibility: "LAB",
      templates: [{ language: "PYTHON", starterCode: "pass" }],
      testCases: [{ input: "a", expectedOutput: "a", isHidden: true }],
    });
    await expectAppError(
      createStudentSubmission(
        student.user.id,
        {
          problemId: wrongAssignmentProblem.id,
          assignmentId: closed.id,
          language: "PYTHON",
          sourceCode: "print(1)",
        },
        { rateLimiter: createMemoryRateLimiter(), enqueue },
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    // Queue failure marks the row SYSTEM_ERROR and returns 503.
    const failingEnqueue = vi.fn(async () => {
      throw new Error("queue down");
    });
    const beforeCount = await prisma.submission.count();
    const queueError = await expectAppError(
      createStudentSubmission(
        otherStudent.user.id,
        {
          problemId: problem.id,
          assignmentId: assignment.id,
          language: "JAVA",
          sourceCode: "class Main {}",
        },
        { rateLimiter: createMemoryRateLimiter(), enqueue: failingEnqueue },
      ),
      { statusCode: 503, code: "SUBMISSION_QUEUE_UNAVAILABLE" },
    );
    expect(queueError.message).toContain("temporarily unavailable");
    expect(await prisma.submission.count()).toBe(beforeCount + 1);
    const failedRow = await prisma.submission.findFirstOrThrow({
      where: { studentId: otherStudent.student.id, language: "JAVA" },
    });
    expect(failedRow.status).toBe("SYSTEM_ERROR");
    expect(failedRow.completedAt).not.toBeNull();
    expect(failedRow.stdout).toBeNull();
    expect(failedRow.stderr).toContain("queue");
    const failedDetail = await getStudentSubmissionDetail(
      otherStudent.user.id,
      failedRow.id,
    );
    expect(failedDetail).toMatchObject({
      status: "SYSTEM_ERROR",
      compileOutput: null,
      stdout: null,
      stderr: null,
    });

    // A student without a profile gets 403 before any queue interaction.
    const noProfile = await createTestUser({
      email: "submission-noprofile@test.local",
      role: "STUDENT",
    });
    await expectAppError(
      createStudentSubmission(
        noProfile.user.id,
        {
          problemId: problem.id,
          language: "PYTHON",
          sourceCode: "print(1)",
        },
        { rateLimiter: createMemoryRateLimiter(), enqueue },
      ),
      { statusCode: 403, code: "STUDENT_PROFILE_MISSING" },
    );
  });

  it("returns only the student's own submissions and redacts hidden result output", async () => {
    const { world, student, otherStudent, problem, assignment } =
      await setupSubmissionWorld();
    const question = assignment.questions[0]!;

    const graded = await prisma.submission.create({
      data: {
        studentId: student.student.id,
        problemId: problem.id,
        assignmentQuestionId: question.id,
        labId: world.lab.id,
        language: "PYTHON",
        sourceCode: "print(1)",
        isRunOnly: false,
        status: "WRONG_ANSWER",
        compileOutput: "compiled fine",
        stdout: "should-not-leak-graded-stdout",
        stderr: "should-not-leak-graded-stderr",
        passedTests: 1,
        totalTests: 2,
        submittedAt: new Date("2026-12-20T10:00:00.000Z"),
        completedAt: new Date("2026-12-20T10:00:01.000Z"),
        results: {
          create: [
            {
              testCaseId: problem.testCases.find((testCase) => !testCase.isHidden)!.id,
              order: 1,
              verdict: "ACCEPTED",
              isHiddenSnapshot: false,
              executionTimeMs: 11,
              memoryKb: 2048,
              stdout: "visible-stdout",
              stderr: null,
            },
            {
              testCaseId: problem.testCases.find((testCase) => testCase.isHidden)!.id,
              order: 2,
              verdict: "WRONG_ANSWER",
              isHiddenSnapshot: true,
              executionTimeMs: 25,
              memoryKb: 4096,
              stdout: "HIDDEN-LEAK-STDOUT",
              stderr: "HIDDEN-LEAK-STDERR",
            },
          ],
        },
      },
    });

    const runOnly = await prisma.submission.create({
      data: {
        studentId: student.student.id,
        problemId: problem.id,
        language: "PYTHON",
        sourceCode: "print('custom')",
        customInput: "custom-stdin",
        isRunOnly: true,
        status: "ACCEPTED",
        stdout: "custom-stdout",
        stderr: "custom-stderr",
        passedTests: 1,
        totalTests: 1,
        results: {
          create: [
            {
              testCaseId: null,
              order: 1,
              verdict: "ACCEPTED",
              isHiddenSnapshot: false,
              executionTimeMs: 7,
              memoryKb: 1024,
              stdout: "custom-stdout",
              stderr: "custom-stderr",
            },
          ],
        },
      },
    });
    const otherSubmission = await prisma.submission.create({
      data: {
        studentId: otherStudent.student.id,
        problemId: problem.id,
        language: "PYTHON",
        sourceCode: "print(999)",
        isRunOnly: false,
        status: "ACCEPTED",
        submittedAt: new Date("2026-12-20T09:00:00.000Z"),
      },
    });

    const detail = await getStudentSubmissionDetail(student.user.id, graded.id);
    expect(detail.status).toBe("WRONG_ANSWER");
    expect(detail.compileOutput).toBe("compiled fine");
    // Graded submissions never expose top-level stdout/stderr.
    expect(detail.stdout).toBeNull();
    expect(detail.stderr).toBeNull();
    expect(detail.customInput).toBeNull();
    expect(detail.assignment).toMatchObject({
      id: assignment.id,
      order: 1,
      points: 40,
      questionId: question.id,
    });
    expect(detail.results).toHaveLength(2);
    expect(detail.results[0]).toMatchObject({
      order: 1,
      verdict: "ACCEPTED",
      executionTimeMs: 11,
      memoryKb: 2048,
      testCaseId: expect.any(String),
      stdout: "visible-stdout",
    });
    expect(detail.results[1]).toEqual({
      order: 2,
      verdict: "WRONG_ANSWER",
      executionTimeMs: 25,
      memoryKb: 4096,
    });
    expect(detail.results[1]).not.toHaveProperty("testCaseId");
    expect(detail.results[1]).not.toHaveProperty("stdout");
    expect(detail.results[1]).not.toHaveProperty("stderr");
    const gradedJson = JSON.stringify(detail);
    expect(gradedJson).not.toContain("HIDDEN-LEAK-STDOUT");
    expect(gradedJson).not.toContain("HIDDEN-LEAK-STDERR");
    expect(gradedJson).not.toContain("should-not-leak-graded-stdout");
    expect(gradedJson).not.toContain("should-not-leak-graded-stderr");

    const runDetail = await getStudentSubmissionDetail(student.user.id, runOnly.id);
    expect(runDetail).toMatchObject({
      isRunOnly: true,
      customInput: "custom-stdin",
      stdout: "custom-stdout",
      stderr: "custom-stderr",
      results: [
        {
          order: 1,
          verdict: "ACCEPTED",
          testCaseId: null,
          stdout: "custom-stdout",
          stderr: "custom-stderr",
        },
      ],
    });

    // Own list excludes other students' submissions.
    const ownList = await listStudentSubmissions(student.user.id, {
      page: 1,
      pageSize: 20,
      kind: "all",
    });
    expect(ownList.items.map((item) => item.id).sort()).toEqual(
      [graded.id, runOnly.id].sort(),
    );
    expect(ownList.items.some((item) => item.id === otherSubmission.id)).toBe(false);

    // IDOR protections for detail lookups.
    await expectAppError(
      getStudentSubmissionDetail(student.user.id, otherSubmission.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      getStudentSubmissionDetail(otherStudent.user.id, graded.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      getStudentSubmissionDetail(student.user.id, "00000000-0000-4000-8000-000000000000"),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    // SYSTEM_ERROR hides compile/top-level output even for a run-only record.
    await prisma.submission.update({
      where: { id: runOnly.id },
      data: {
        status: "SYSTEM_ERROR",
        compileOutput: "internal compile detail",
        stdout: "internal stdout",
        stderr: "internal stderr",
      },
    });
    const systemErrorRun = await getStudentSubmissionDetail(student.user.id, runOnly.id);
    expect(systemErrorRun).toMatchObject({
      status: "SYSTEM_ERROR",
      compileOutput: null,
      stdout: null,
      stderr: null,
    });
  });
});
