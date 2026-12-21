import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getEnv } from "@/env";
import { prisma } from "@/server/db/prisma";
import { getRateLimiter } from "@/server/rate-limit";
import { createTestUser, resetDatabase } from "../helpers/db";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  setupTeachingWorld,
} from "../helpers/teaching";

const loadCurrentUserMock = vi.hoisted(() => vi.fn());
const enqueueMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/session", () => ({
  loadCurrentUser: loadCurrentUserMock,
}));

vi.mock("@/server/queue/submissions", () => ({
  enqueueJudgeSubmission: enqueueMock,
}));

import { GET as getStudentAssignments } from "@/app/api/v1/student/assignments/route";
import { GET as getStudentDashboard } from "@/app/api/v1/student/dashboard/route";
import { GET as getStudentLabs } from "@/app/api/v1/student/labs/route";
import { GET as getStudentProblems } from "@/app/api/v1/student/problems/route";
import { GET as getStudentProblem } from "@/app/api/v1/student/problems/[slug]/route";
import { POST as postStudentRun } from "@/app/api/v1/student/run/route";
import {
  GET as getStudentSubmissions,
  POST as postStudentSubmission,
} from "@/app/api/v1/student/submissions/route";
import { GET as getStudentSubmission } from "@/app/api/v1/student/submissions/[id]/route";

const BASE = "http://localhost:3000";
const OPEN_START = new Date("2026-12-01T00:00:00.000Z");
const OPEN_DUE = new Date("2027-01-15T18:00:00.000Z");

function request(
  path: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): NextRequest {
  return new NextRequest(`${BASE}${path}`, options);
}

function jsonHeaders(): Record<string, string> {
  return {
    origin: BASE,
    "content-type": "application/json",
  };
}

function sessionFor(account: {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
  };
  mustChangePassword?: boolean;
}) {
  return {
    ...account.user,
    mustChangePassword: account.mustChangePassword ?? false,
  };
}

async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<{ error: { code: string; details?: unknown } }> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as {
    error: { code: string; message: string; details?: unknown };
  };
  expect(body.error.code).toBe(code);
  return body;
}

async function setupApiWorld() {
  const world = await setupTeachingWorld();
  const student = await createStudentAccount({
    email: "api-submission-student@test.local",
    name: "API Submission Student",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-5001",
  });
  const otherStudent = await createStudentAccount({
    email: "api-other-student@test.local",
    name: "API Other Student",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-5002",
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
    title: "API Submission Problem",
    slug: "api-submission-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    templates: [{ language: "PYTHON", starterCode: "print(input())\n" }],
    testCases: [
      {
        input: "visible-api-input\n",
        expectedOutput: "visible-api-output\n",
        explanation: "Visible sample",
        isHidden: false,
        order: 1,
      },
      {
        input: "hidden-api-input\n",
        expectedOutput: "hidden-api-output\n",
        isHidden: true,
        order: 2,
      },
    ],
  });
  const assignment = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "API Submission Assignment",
    status: "PUBLISHED",
    startAt: OPEN_START,
    dueAt: OPEN_DUE,
    batchIds: [world.batch.id],
    questions: [{ problemId: problem.id, points: 20, order: 1 }],
  });
  return { world, student, otherStudent, problem, assignment };
}

describe("student workspace and submission API integration", () => {
  beforeEach(async () => {
    await resetDatabase();
    loadCurrentUserMock.mockReset();
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  it("enforces auth, roles, CSRF, validation, and serves redacted student workspace data", async () => {
    const { world, student, problem, assignment } = await setupApiWorld();

    loadCurrentUserMock.mockResolvedValue(null);
    await expectError(await getStudentProblems(request("/api/v1/student/problems")), 401, "UNAUTHORIZED");
    await expectError(await getStudentSubmissions(request("/api/v1/student/submissions")), 401, "UNAUTHORIZED");
    await expectError(
      await postStudentRun(
        request("/api/v1/student/run", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            problemId: problem.id,
            language: "PYTHON",
            sourceCode: "print(1)",
          }),
        }),
      ),
      401,
      "UNAUTHORIZED",
    );

    // Teachers and admins cannot use student endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    await expectError(await getStudentProblems(request("/api/v1/student/problems")), 403, "FORBIDDEN");
    await expectError(await getStudentDashboard(request("/api/v1/student/dashboard")), 403, "FORBIDDEN");
    await expectError(await getStudentLabs(request("/api/v1/student/labs")), 403, "FORBIDDEN");

    // Students requiring a password change are blocked.
    loadCurrentUserMock.mockResolvedValue(
      sessionFor({ ...student, mustChangePassword: true }),
    );
    await expectError(await getStudentProblems(request("/api/v1/student/problems")), 403, "PASSWORD_CHANGE_REQUIRED");

    loadCurrentUserMock.mockResolvedValue(sessionFor(student));
    const problemsResponse = await getStudentProblems(
      request("/api/v1/student/problems?difficulty=MEDIUM&page=1"),
    );
    expect(problemsResponse.status).toBe(200);
    expect(problemsResponse.headers.get("cache-control")).toContain("no-store");
    const problemsBody = (await problemsResponse.json()) as {
      data: Array<Record<string, unknown>>;
      meta: Record<string, unknown>;
    };
    expect(problemsBody.meta).toMatchObject({ page: 1, pageSize: 20, total: 0 });
    expect(problemsBody.data).toEqual([]);

    // Without difficulty filter the accessible problem is listed, hidden content absent.
    const allProblemsResponse = await getStudentProblems(
      request("/api/v1/student/problems"),
    );
    const allProblemsBody = (await allProblemsResponse.json()) as {
      data: Array<{ id: string; hiddenTestCount: number }>;
      meta: Record<string, unknown>;
    };
    expect(allProblemsBody.data.map((item) => item.id)).toEqual([problem.id]);
    expect(allProblemsBody.data[0]!.hiddenTestCount).toBe(1);
    const allProblemsJson = JSON.stringify(allProblemsBody);
    expect(allProblemsJson).not.toContain("hidden-api-input");
    expect(allProblemsJson).not.toContain("hidden-api-output");
    expect(allProblemsJson).not.toContain("isHidden");

    const workspaceResponse = await getStudentProblem(
      request(`/api/v1/student/problems/${problem.slug}?assignmentId=${assignment.id}`),
      { params: Promise.resolve({ slug: problem.slug }) },
    );
    expect(workspaceResponse.status).toBe(200);
    const workspaceBody = (await workspaceResponse.json()) as {
      data: {
        problem: { testCases: Array<Record<string, unknown>>; hiddenTestCount: number };
        assignment: { id: string } | null;
        permissions: Record<string, unknown>;
        supportedLanguages: string[];
      };
    };
    expect(workspaceBody.data.assignment?.id).toBe(assignment.id);
    expect(workspaceBody.data.permissions).toMatchObject({ canRun: true, canSubmit: true });
    expect(workspaceBody.data.problem.testCases).toHaveLength(1);
    expect(workspaceBody.data.problem.hiddenTestCount).toBe(1);
    expect(workspaceBody.data.supportedLanguages).toEqual([
      "PYTHON",
      "C",
      "CPP",
      "JAVA",
      "JAVASCRIPT",
    ]);
    const workspaceJson = JSON.stringify(workspaceBody);
    expect(workspaceJson).not.toContain("hidden-api-input");
    expect(workspaceJson).not.toContain("hidden-api-output");

    await expectError(
      await getStudentProblem(
        request(
          `/api/v1/student/problems/${problem.slug}?assignmentId=00000000-0000-4000-8000-000000000000`,
        ),
        { params: Promise.resolve({ slug: problem.slug }) },
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getStudentProblem(
        request("/api/v1/student/problems/unknown-slug"),
        { params: Promise.resolve({ slug: "unknown-slug" }) },
      ),
      404,
      "NOT_FOUND",
    );

    const labsResponse = await getStudentLabs(request("/api/v1/student/labs"));
    expect(labsResponse.status).toBe(200);
    const labsBody = (await labsResponse.json()) as {
      data: Array<{ id: string }>;
      meta: Record<string, unknown>;
    };
    expect(labsBody.data.map((lab) => lab.id)).toEqual([world.lab.id]);
    expect(labsBody.meta.studentId).toBe("STU-5001");

    const dashboardResponse = await getStudentDashboard(request("/api/v1/student/dashboard"));
    expect(dashboardResponse.status).toBe(200);
    const dashboardBody = (await dashboardResponse.json()) as {
      data: { stats: Record<string, number>; profile: { studentId: string } };
    };
    expect(dashboardBody.data.profile.studentId).toBe("STU-5001");
    expect(dashboardBody.data.stats.totalSubmissions).toBe(0);

    const assignmentsResponse = await getStudentAssignments(
      request("/api/v1/student/assignments"),
    );
    expect(assignmentsResponse.status).toBe(200);

    // Mutations enforce same-origin and JSON content type.
    loadCurrentUserMock.mockResolvedValue(sessionFor(student));
    await expectError(
      await postStudentRun(
        request("/api/v1/student/run", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            problemId: problem.id,
            language: "PYTHON",
            sourceCode: "print(1)",
          }),
        }),
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await postStudentRun(
        request("/api/v1/student/run", {
          method: "POST",
          headers: { origin: BASE, "content-type": "text/plain" },
          body: JSON.stringify({
            problemId: problem.id,
            language: "PYTHON",
            sourceCode: "print(1)",
          }),
        }),
      ),
      415,
      "UNSUPPORTED_MEDIA_TYPE",
    );
    const validationError = await expectError(
      await postStudentRun(
        request("/api/v1/student/run", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            problemId: problem.id,
            language: "RUST",
            sourceCode: "fn main() {}",
          }),
        }),
      ),
      422,
      "VALIDATION_ERROR",
    );
    expect(Array.isArray(validationError.error.details)).toBe(true);
    expect(enqueueMock).not.toHaveBeenCalled();

    // A student without a profile is forbidden from student workspace endpoints.
    const noProfile = await createTestUser({
      email: "api-noprofile@test.local",
      role: "STUDENT",
    });
    loadCurrentUserMock.mockResolvedValue(sessionFor(noProfile));
    await expectError(
      await getStudentProblems(request("/api/v1/student/problems")),
      403,
      "STUDENT_PROFILE_MISSING",
    );
  });

  it("creates runs and submissions, lists own history, and handles 404, 409, 429, and queue failures", async () => {
    const { student, otherStudent, problem, assignment } = await setupApiWorld();
    loadCurrentUserMock.mockResolvedValue(sessionFor(student));

    const runResponse = await postStudentRun(
      request("/api/v1/student/run", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({
          problemId: problem.id,
          assignmentId: assignment.id,
          language: "PYTHON",
          sourceCode: "print(input())",
          customInput: "hello\n",
        }),
      }),
    );
    expect(runResponse.status).toBe(201);
    const runBody = (await runResponse.json()) as {
      data: { id: string; status: string; isRunOnly: boolean; customInput: string | null };
    };
    expect(runBody.data).toMatchObject({
      status: "PENDING",
      isRunOnly: true,
      customInput: "hello\n",
    });
    expect(enqueueMock).toHaveBeenCalledTimes(1);
    expect(enqueueMock).toHaveBeenCalledWith(runBody.data.id);
    expect(enqueueMock.mock.calls[0]).toEqual([runBody.data.id]);

    const submitResponse = await postStudentSubmission(
      request("/api/v1/student/submissions", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({
          problemId: problem.id,
          assignmentId: assignment.id,
          language: "CPP",
          sourceCode: "int main() { return 0; }",
        }),
      }),
    );
    expect(submitResponse.status).toBe(201);
    const submitBody = (await submitResponse.json()) as {
      data: { id: string; status: string; isRunOnly: boolean };
    };
    expect(submitBody.data).toMatchObject({ status: "PENDING", isRunOnly: false });
    expect(enqueueMock).toHaveBeenCalledWith(submitBody.data.id);

    // List endpoint returns both items with kind/status filters.
    const listResponse = await getStudentSubmissions(
      request("/api/v1/student/submissions"),
    );
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      data: Array<{ id: string }>;
      meta: { total: number };
    };
    expect(listBody.meta.total).toBe(2);
    expect(listBody.data.map((item) => item.id).sort()).toEqual(
      [runBody.data.id, submitBody.data.id].sort(),
    );

    const runsResponse = await getStudentSubmissions(
      request("/api/v1/student/submissions?kind=runs"),
    );
    const runsBody = (await runsResponse.json()) as {
      data: Array<{ id: string }>;
    };
    expect(runsBody.data.map((item) => item.id)).toEqual([runBody.data.id]);

    const gradedResponse = await getStudentSubmissions(
      request("/api/v1/student/submissions?kind=submissions&status=PENDING"),
    );
    const gradedBody = (await gradedResponse.json()) as {
      data: Array<{ id: string }>;
    };
    expect(gradedBody.data.map((item) => item.id)).toEqual([submitBody.data.id]);

    // Detail endpoint allows own submission and rejects malformed/foreign IDs.
    const detailResponse = await getStudentSubmission(
      request(`/api/v1/student/submissions/${submitBody.data.id}`),
      { params: Promise.resolve({ id: submitBody.data.id }) },
    );
    expect(detailResponse.status).toBe(200);
    await expectError(
      await getStudentSubmission(
        request("/api/v1/student/submissions/not-a-uuid"),
        { params: Promise.resolve({ id: "not-a-uuid" }) },
      ),
      404,
      "NOT_FOUND",
    );
    loadCurrentUserMock.mockResolvedValue(sessionFor(otherStudent));
    await expectError(
      await getStudentSubmission(
        request(`/api/v1/student/submissions/${submitBody.data.id}`),
        { params: Promise.resolve({ id: submitBody.data.id }) },
      ),
      404,
      "NOT_FOUND",
    );

    // Closed / upcoming assignments return 409 through the API.
    loadCurrentUserMock.mockResolvedValue(sessionFor(student));
    const upcoming = await createAssignmentFixture({
      labId: assignment.labId,
      createdById: assignment.createdById,
      title: "API Upcoming Assignment",
      status: "PUBLISHED",
      startAt: new Date("2027-06-01T00:00:00.000Z"),
      dueAt: new Date("2027-07-01T18:00:00.000Z"),
      batchIds: assignment.batches.map((entry) => entry.batchId),
      questions: [{ problemId: problem.id, points: 5 }],
    });
    await expectError(
      await postStudentSubmission(
        request("/api/v1/student/submissions", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            problemId: problem.id,
            assignmentId: upcoming.id,
            language: "PYTHON",
            sourceCode: "print(1)",
          }),
        }),
      ),
      409,
      "ASSIGNMENT_NOT_OPEN",
    );

    // Exceeding the run rate limit returns 429 with Retry-After and no enqueue.
    const env = getEnv();
    const limiter = getRateLimiter();
    for (let i = 0; i < env.SUBMISSION_RUN_RATE_LIMIT; i += 1) {
      await limiter.consume(`submission:run:user:${student.user.id}`, env.SUBMISSION_RUN_RATE_LIMIT, env.SUBMISSION_RUN_RATE_WINDOW_SECONDS);
    }
    const enqueueCallsBeforeLimit = enqueueMock.mock.calls.length;
    const rateLimited = await postStudentRun(
      request("/api/v1/student/run", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({
          problemId: problem.id,
          assignmentId: assignment.id,
          language: "PYTHON",
          sourceCode: "print(1)",
        }),
      }),
    );
    const rateErrorBody = await expectError(rateLimited, 429, "RATE_LIMITED");
    const retryAfter = Number(rateLimited.headers.get("retry-after"));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(
      (rateErrorBody.error.details as { retryAfterSeconds?: number })
        .retryAfterSeconds,
    ).toBeGreaterThanOrEqual(1);
    expect(enqueueMock.mock.calls.length).toBe(enqueueCallsBeforeLimit);

    // Queue failure returns 503 and persists a SYSTEM_ERROR row.
    enqueueMock.mockRejectedValueOnce(new Error("queue unavailable"));
    loadCurrentUserMock.mockResolvedValue(sessionFor(otherStudent));
    const queueFailed = await postStudentSubmission(
      request("/api/v1/student/submissions", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({
          problemId: problem.id,
          assignmentId: assignment.id,
          language: "PYTHON",
          sourceCode: "print(1)",
        }),
      }),
    );
    await expectError(queueFailed, 503, "SUBMISSION_QUEUE_UNAVAILABLE");
    const failedRow = await prisma.submission.findFirstOrThrow({
      where: { studentId: otherStudent.student.id },
    });
    expect(failedRow.status).toBe("SYSTEM_ERROR");
    expect(failedRow.completedAt).not.toBeNull();
  });
});
