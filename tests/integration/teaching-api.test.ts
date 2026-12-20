import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/prisma";
import { resetDatabase } from "../helpers/db";
import {
  addBatchToLab,
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  FUTURE_DUE,
  FUTURE_START,
  setupTeachingWorld,
} from "../helpers/teaching";

const loadCurrentUserMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/session", () => ({
  loadCurrentUser: loadCurrentUserMock,
}));

import {
  GET as getTeacherAssignments,
  POST as createTeacherAssignment,
} from "@/app/api/v1/teacher/assignments/route";
import {
  DELETE as deleteTeacherAssignment,
  GET as getTeacherAssignment,
  PATCH as updateTeacherAssignment,
} from "@/app/api/v1/teacher/assignments/[id]/route";
import { POST as publishTeacherAssignment } from "@/app/api/v1/teacher/assignments/[id]/publish/route";
import { POST as archiveTeacherAssignment } from "@/app/api/v1/teacher/assignments/[id]/archive/route";
import { POST as addTeacherAssignmentQuestion } from "@/app/api/v1/teacher/assignments/[id]/questions/route";
import { PUT as reorderTeacherAssignmentQuestions } from "@/app/api/v1/teacher/assignments/[id]/questions/reorder/route";
import { PATCH as updateTeacherAssignmentQuestion } from "@/app/api/v1/teacher/assignments/[id]/questions/[questionId]/route";
import {
  GET as getTeacherProblems,
  POST as createTeacherProblem,
} from "@/app/api/v1/teacher/problems/route";
import {
  PATCH as updateTeacherProblem,
  GET as getTeacherProblem,
} from "@/app/api/v1/teacher/problems/[id]/route";
import { POST as setTeacherProblemStatus } from "@/app/api/v1/teacher/problems/[id]/status/route";
import { POST as createTeacherTestCase } from "@/app/api/v1/teacher/problems/[id]/test-cases/route";
import { PUT as reorderTeacherTestCases } from "@/app/api/v1/teacher/problems/[id]/test-cases/reorder/route";
import { PATCH as updateTeacherTestCase } from "@/app/api/v1/teacher/problems/[id]/test-cases/[testCaseId]/route";
import {
  GET as getAdminAssignments,
  POST as createAdminAssignment,
} from "@/app/api/v1/admin/assignments/route";
import {
  PATCH as updateAdminAssignment,
} from "@/app/api/v1/admin/assignments/[id]/route";
import { POST as publishAdminAssignment } from "@/app/api/v1/admin/assignments/[id]/publish/route";
import { POST as unpublishAdminAssignment } from "@/app/api/v1/admin/assignments/[id]/unpublish/route";
import { POST as archiveAdminAssignment } from "@/app/api/v1/admin/assignments/[id]/archive/route";
import { POST as addAdminAssignmentQuestion } from "@/app/api/v1/admin/assignments/[id]/questions/route";
import {
  GET as getAdminProblems,
  POST as createAdminProblem,
} from "@/app/api/v1/admin/problems/route";
import { PATCH as updateAdminProblem } from "@/app/api/v1/admin/problems/[id]/route";
import { POST as setAdminProblemStatus } from "@/app/api/v1/admin/problems/[id]/status/route";
import { DELETE as deleteAdminTestCase } from "@/app/api/v1/admin/problems/[id]/test-cases/[testCaseId]/route";
import { GET as getStudentAssignments } from "@/app/api/v1/student/assignments/route";
import { GET as getStudentAssignment } from "@/app/api/v1/student/assignments/[id]/route";

const BASE = "http://localhost:3000";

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

function jsonHeaders(overrides: Record<string, string> = {}) {
  return {
    origin: BASE,
    "content-type": "application/json",
    ...overrides,
  };
}

function sessionFor(account: {
  user: {
    id: string;
    name: string;
    email: string;
    role: string;
    status: string;
    mustChangePassword?: boolean;
  };
}) {
  return {
    ...account.user,
    mustChangePassword: false,
  };
}

async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<Record<string, unknown>> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as {
    error: { code: string; message: string; details?: unknown };
  };
  expect(body.error.code).toBe(code);
  return body as unknown as Record<string, unknown>;
}

function assignmentBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    title: "API Created Assignment",
    description: "Assignment created through the teacher API.",
    startAt: FUTURE_START.toISOString(),
    dueAt: FUTURE_DUE.toISOString(),
    ...overrides,
  });
}

function problemBody(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    title: "API Created Problem",
    description: "Problem created through the teaching API.",
    difficulty: "EASY",
    templates: [
      { language: "PYTHON", starterCode: "def solve():\n    pass\n" },
    ],
    testCases: [
      {
        input: "1\n",
        expectedOutput: "1\n",
        explanation: "Sample",
        isHidden: false,
      },
      {
        input: "2\n",
        expectedOutput: "2\n",
        explanation: null,
        isHidden: true,
      },
    ],
    ...overrides,
  });
}

describe("teaching API route integration", () => {
  beforeEach(async () => {
    await resetDatabase();
    loadCurrentUserMock.mockReset();
  });

  it("enforces authentication and role boundaries across teacher, admin, and student endpoints", async () => {
    const world = await setupTeachingWorld();
    const student = await createStudentAccount({
      email: "api-student@test.local",
      name: "API Student",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: world.batch.id,
      studentCode: "STU-1000",
    });

    loadCurrentUserMock.mockResolvedValue(null);
    await expectError(await getTeacherAssignments(request("/api/v1/teacher/assignments")), 401, "UNAUTHORIZED");
    await expectError(await getAdminAssignments(request("/api/v1/admin/assignments")), 401, "UNAUTHORIZED");
    await expectError(await getStudentAssignments(request("/api/v1/student/assignments")), 401, "UNAUTHORIZED");
    await expectError(await getTeacherProblems(request("/api/v1/teacher/problems")), 401, "UNAUTHORIZED");

    // Teacher cannot call admin or student endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    await expectError(await getAdminAssignments(request("/api/v1/admin/assignments")), 403, "FORBIDDEN");
    await expectError(await getAdminProblems(request("/api/v1/admin/problems")), 403, "FORBIDDEN");
    await expectError(await getStudentAssignments(request("/api/v1/student/assignments")), 403, "FORBIDDEN");
    await expectError(
      await createAdminAssignment(
        request("/api/v1/admin/assignments", {
          method: "POST",
          headers: jsonHeaders(),
          body: assignmentBody({ labId: world.lab.id }),
        }),
      ),
      403,
      "FORBIDDEN",
    );

    // Student cannot call teacher or admin endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(student));
    await expectError(await getTeacherAssignments(request("/api/v1/teacher/assignments")), 403, "FORBIDDEN");
    await expectError(await getTeacherProblems(request("/api/v1/teacher/problems")), 403, "FORBIDDEN");
    await expectError(await getAdminAssignments(request("/api/v1/admin/assignments")), 403, "FORBIDDEN");
    await expectError(
      await createTeacherAssignment(
        request("/api/v1/teacher/assignments", {
          method: "POST",
          headers: jsonHeaders(),
          body: assignmentBody(),
        }),
      ),
      403,
      "FORBIDDEN",
    );

    // Super admin cannot call teacher or student endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));
    await expectError(await getTeacherAssignments(request("/api/v1/teacher/assignments")), 403, "FORBIDDEN");
    await expectError(await getTeacherProblems(request("/api/v1/teacher/problems")), 403, "FORBIDDEN");
    await expectError(await getStudentAssignments(request("/api/v1/student/assignments")), 403, "FORBIDDEN");

    // Forced password change blocks teacher endpoints.
    loadCurrentUserMock.mockResolvedValue({
      ...sessionFor(world.teacher),
      mustChangePassword: true,
    });
    await expectError(await getTeacherAssignments(request("/api/v1/teacher/assignments")), 403, "PASSWORD_CHANGE_REQUIRED");

    // A teacher without an active lab gets an explicit error code.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacherWithoutLab));
    await expectError(await getTeacherAssignments(request("/api/v1/teacher/assignments")), 403, "NO_ACTIVE_LAB");
    await expectError(
      await createTeacherProblem(
        request("/api/v1/teacher/problems", {
          method: "POST",
          headers: jsonHeaders(),
          body: problemBody(),
        }),
      ),
      403,
      "NO_ACTIVE_LAB",
    );

    // A student user without a student profile gets the explicit profile error.
    const noProfile = await prisma.user.create({
      data: {
        name: "No Profile",
        email: "api-no-profile@test.local",
        passwordHash: "not-used-in-route-tests",
        role: "STUDENT",
        status: "ACTIVE",
        mustChangePassword: false,
      },
    });
    loadCurrentUserMock.mockResolvedValue({
      id: noProfile.id,
      role: "STUDENT",
      status: "ACTIVE",
      mustChangePassword: false,
    });
    await expectError(await getStudentAssignments(request("/api/v1/student/assignments")), 403, "STUDENT_PROFILE_MISSING");
  });

  it("enforces CSRF, JSON content type, validation, and response envelopes on teacher routes", async () => {
    const world = await setupTeachingWorld();
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    const url = "/api/v1/teacher/assignments";

    await expectError(
      await createTeacherAssignment(
        request(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: assignmentBody(),
        }),
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await createTeacherAssignment(
        request(url, {
          method: "POST",
          headers: jsonHeaders({ origin: "https://evil.example" }),
          body: assignmentBody(),
        }),
      ),
      403,
      "CSRF_ORIGIN_MISMATCH",
    );
    await expectError(
      await createTeacherAssignment(
        request(url, {
          method: "POST",
          headers: {
            origin: BASE,
            "content-type": "text/plain",
          },
          body: assignmentBody(),
        }),
      ),
      415,
      "UNSUPPORTED_MEDIA_TYPE",
    );
    await expectError(
      await createTeacherAssignment(
        request(url, {
          method: "POST",
          headers: jsonHeaders(),
          body: "{not-json",
        }),
      ),
      400,
      "BAD_REQUEST",
    );
    await expectError(
      await createTeacherAssignment(
        request(url, {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({ title: "x" }),
        }),
      ),
      422,
      "VALIDATION_ERROR",
    );

    const createResponse = await createTeacherAssignment(
      request(url, {
        method: "POST",
        headers: jsonHeaders(),
        body: assignmentBody({
          batchIds: [world.batch.id],
          labId: world.secondLab.id,
          title: "API Scoped Assignment",
        }),
      }),
    );
    expect(createResponse.status).toBe(201);
    expect(createResponse.headers.get("cache-control")).toContain("no-store");
    const createPayload = (await createResponse.json()) as {
      data: { id: string; labId: string; status: string; batchCount: number };
    };
    expect(createPayload.data).toMatchObject({
      labId: world.lab.id,
      status: "DRAFT",
      batchCount: 1,
    });

    const listResponse = await getTeacherAssignments(
      request(`${url}?status=DRAFT&q=scoped`),
    );
    expect(listResponse.status).toBe(200);
    const listPayload = (await listResponse.json()) as {
      data: Array<{ id: string }>;
      meta: {
        page: number;
        pageSize: number;
        total: number;
        totalPages: number;
      };
    };
    expect(listPayload.data.map((item) => item.id)).toEqual([
      createPayload.data.id,
    ]);
    expect(listPayload.meta).toMatchObject({
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    });

    const detailResponse = await getTeacherAssignment(
      request(`${url}/${createPayload.data.id}`),
      { params: Promise.resolve({ id: createPayload.data.id }) },
    );
    expect(detailResponse.status).toBe(200);
    expect(await detailResponse.json()).toMatchObject({
      data: { id: createPayload.data.id, labId: world.lab.id },
    });

    const updateResponse = await updateTeacherAssignment(
      request(`${url}/${createPayload.data.id}`, {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ title: "API Updated Assignment" }),
      }),
      { params: Promise.resolve({ id: createPayload.data.id }) },
    );
    expect(updateResponse.status).toBe(200);
    expect(await updateResponse.json()).toMatchObject({
      data: { title: "API Updated Assignment" },
    });

    // DELETE action requires origin but not JSON content type.
    await expectError(
      await deleteTeacherAssignment(
        request(`${url}/${createPayload.data.id}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: createPayload.data.id }) },
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    const deleteResponse = await deleteTeacherAssignment(
      request(`${url}/${createPayload.data.id}`, {
        method: "DELETE",
        headers: { origin: BASE },
      }),
      { params: Promise.resolve({ id: createPayload.data.id }) },
    );
    expect(deleteResponse.status).toBe(200);
    expect(await deleteResponse.json()).toEqual({
      data: { id: createPayload.data.id },
    });

    // Cross-lab detail is hidden behind 404.
    const otherLab = await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab API Assignment",
      status: "DRAFT",
    });
    await expectError(
      await getTeacherAssignment(request(`${url}/${otherLab.id}`), {
        params: Promise.resolve({ id: otherLab.id }),
      }),
      404,
      "NOT_FOUND",
    );
  });

  it("runs teacher problem, test case, assignment question, publish, and override-guard routes", async () => {
    const world = await setupTeachingWorld();
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));

    const problemResponse = await createTeacherProblem(
      request("/api/v1/teacher/problems", {
        method: "POST",
        headers: jsonHeaders(),
        body: problemBody({
          labId: world.secondLab.id,
          visibility: "PUBLIC",
        }),
      }),
    );
    expect(problemResponse.status).toBe(201);
    const problemPayload = (await problemResponse.json()) as {
      data: {
        id: string;
        labId: string;
        visibility: string;
        status: string;
        slug: string;
        testCases: Array<{ id: string }>;
      };
    };
    const problem = problemPayload.data;
    expect(problem).toMatchObject({
      labId: world.lab.id,
      visibility: "LAB",
      status: "DRAFT",
      slug: "api-created-problem",
    });
    expect(problem.testCases).toHaveLength(2);

    const problemsList = await getTeacherProblems(
      request("/api/v1/teacher/problems?q=api"),
    );
    expect(problemsList.status).toBe(200);
    expect(await problemsList.json()).toMatchObject({
      data: [{ id: problem.id }],
      meta: { total: 1 },
    });

    const problemDetail = await getTeacherProblem(
      request(`/api/v1/teacher/problems/${problem.id}`),
      { params: Promise.resolve({ id: problem.id }) },
    );
    expect(problemDetail.status).toBe(200);

    const updatedProblem = await updateTeacherProblem(
      request(`/api/v1/teacher/problems/${problem.id}`, {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ title: "API Updated Problem", difficulty: "MEDIUM" }),
      }),
      { params: Promise.resolve({ id: problem.id }) },
    );
    expect(updatedProblem.status).toBe(200);
    expect(await updatedProblem.json()).toMatchObject({
      data: { title: "API Updated Problem", difficulty: "MEDIUM" },
    });

    const newCaseResponse = await createTeacherTestCase(
      request(`/api/v1/teacher/problems/${problem.id}/test-cases`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({
          input: "3\n",
          expectedOutput: "3\n",
          isHidden: true,
          order: 1,
        }),
      }),
      { params: Promise.resolve({ id: problem.id }) },
    );
    expect(newCaseResponse.status).toBe(201);
    const newCase = (await newCaseResponse.json()) as {
      data: { id: string; order: number };
    };
    expect(newCase.data.order).toBe(1);

    const updatedCase = await updateTeacherTestCase(
      request(
        `/api/v1/teacher/problems/${problem.id}/test-cases/${newCase.data.id}`,
        {
          method: "PATCH",
          headers: jsonHeaders(),
          body: JSON.stringify({ input: "4\n", order: 2 }),
        },
      ),
      {
        params: Promise.resolve({ id: problem.id, testCaseId: newCase.data.id }),
      },
    );
    expect(updatedCase.status).toBe(200);
    expect(await updatedCase.json()).toMatchObject({
      data: { id: newCase.data.id, input: "4\n", order: 2 },
    });

    const casesDetail = (await (
      await getTeacherProblem(request(`/api/v1/teacher/problems/${problem.id}`), {
        params: Promise.resolve({ id: problem.id }),
      })
    ).json()) as { data: { testCases: Array<{ id: string }> } };
    expect(casesDetail.data.testCases).toHaveLength(3);
    const reversedIds = [...casesDetail.data.testCases]
      .reverse()
      .map((testCase) => testCase.id);
    const reorderResponse = await reorderTeacherTestCases(
      request(`/api/v1/teacher/problems/${problem.id}/test-cases/reorder`, {
        method: "PUT",
        headers: jsonHeaders(),
        body: JSON.stringify({ testCaseIds: reversedIds }),
      }),
      { params: Promise.resolve({ id: problem.id }) },
    );
    expect(reorderResponse.status).toBe(200);
    expect(await reorderResponse.json()).toMatchObject({
      data: {
        testCases: reversedIds.map((id) => ({ id })),
      },
    });

    // Teacher assignment lifecycle through routes.
    const assignmentResponse = await createTeacherAssignment(
      request("/api/v1/teacher/assignments", {
        method: "POST",
        headers: jsonHeaders(),
        body: assignmentBody({
          title: "API Lifecycle Assignment",
          batchIds: [world.batch.id],
        }),
      }),
    );
    expect(assignmentResponse.status).toBe(201);
    const assignment = ((await assignmentResponse.json()) as { data: { id: string } })
      .data;

    const addQuestionResponse = await addTeacherAssignmentQuestion(
      request(`/api/v1/teacher/assignments/${assignment.id}/questions`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ problemId: problem.id, points: 20 }),
      }),
      { params: Promise.resolve({ id: assignment.id }) },
    );
    expect(addQuestionResponse.status).toBe(201);
    const withQuestion = (await addQuestionResponse.json()) as {
      data: { questions: Array<{ id: string; points: number }> };
    };
    const questionId = withQuestion.data.questions[0]!.id;
    expect(withQuestion.data.questions[0]?.points).toBe(20);

    const updateQuestionResponse = await updateTeacherAssignmentQuestion(
      request(
        `/api/v1/teacher/assignments/${assignment.id}/questions/${questionId}`,
        {
          method: "PATCH",
          headers: jsonHeaders(),
          body: JSON.stringify({ points: 25 }),
        },
      ),
      {
        params: Promise.resolve({ id: assignment.id, questionId }),
      },
    );
    expect(updateQuestionResponse.status).toBe(200);
    expect(await updateQuestionResponse.json()).toMatchObject({
      data: { questions: [{ id: questionId, points: 25 }] },
    });

    const reorderQuestionsResponse = await reorderTeacherAssignmentQuestions(
      request(`/api/v1/teacher/assignments/${assignment.id}/questions/reorder`, {
        method: "PUT",
        headers: jsonHeaders(),
        body: JSON.stringify({ questionIds: [questionId] }),
      }),
      { params: Promise.resolve({ id: assignment.id }) },
    );
    expect(reorderQuestionsResponse.status).toBe(200);

    // Publish action requires origin but no JSON body.
    await expectError(
      await publishTeacherAssignment(
        request(`/api/v1/teacher/assignments/${assignment.id}/publish`, {
          method: "POST",
        }),
        { params: Promise.resolve({ id: assignment.id }) },
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    const publishResponse = await publishTeacherAssignment(
      request(`/api/v1/teacher/assignments/${assignment.id}/publish`, {
        method: "POST",
        headers: { origin: BASE },
      }),
      { params: Promise.resolve({ id: assignment.id }) },
    );
    expect(publishResponse.status).toBe(200);
    expect(await publishResponse.json()).toMatchObject({
      data: { id: assignment.id, status: "PUBLISHED", isLocked: true },
    });

    await expectError(
      await publishTeacherAssignment(
        request(`/api/v1/teacher/assignments/${assignment.id}/publish`, {
          method: "POST",
          headers: { origin: BASE },
        }),
        { params: Promise.resolve({ id: assignment.id }) },
      ),
      409,
      "ASSIGNMENT_NOT_DRAFT",
    );

    // Teacher override attempts are rejected with OVERRIDE_FORBIDDEN.
    await expectError(
      await updateTeacherAssignment(
        request(`/api/v1/teacher/assignments/${assignment.id}`, {
          method: "PATCH",
          headers: jsonHeaders(),
          body: JSON.stringify({
            title: "Override Attempt",
            overrideReason: "Teacher cannot override",
          }),
        }),
        { params: Promise.resolve({ id: assignment.id }) },
      ),
      403,
      "OVERRIDE_FORBIDDEN",
    );
    await expectError(
      await archiveTeacherAssignment(
        request(`/api/v1/teacher/assignments/${assignment.id}/archive`, {
          method: "POST",
          headers: {
            origin: BASE,
            "content-type": "application/json",
          },
          body: JSON.stringify({ overrideReason: "Teacher cannot override" }),
        }),
        { params: Promise.resolve({ id: assignment.id }) },
      ),
      403,
      "OVERRIDE_FORBIDDEN",
    );

    const archiveResponse = await archiveTeacherAssignment(
      request(`/api/v1/teacher/assignments/${assignment.id}/archive`, {
        method: "POST",
        headers: { origin: BASE },
      }),
      { params: Promise.resolve({ id: assignment.id }) },
    );
    expect(archiveResponse.status).toBe(200);
    expect(await archiveResponse.json()).toMatchObject({
      data: { status: "ARCHIVED" },
    });

    // Problem status route enforces teacher transition rules.
    const draftProblem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft API Status Problem",
      templates: [{ language: "PYTHON", starterCode: "print(1)" }],
      testCases: [
        { input: "1", expectedOutput: "1", isHidden: false },
        { input: "2", expectedOutput: "2", isHidden: true },
      ],
    });
    const publishProblemResponse = await setTeacherProblemStatus(
      request(`/api/v1/teacher/problems/${draftProblem.id}/status`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({
          status: "PUBLISHED",
          overrideReason: "Teacher should not send override reason",
        }),
      }),
      { params: Promise.resolve({ id: draftProblem.id }) },
    );
    expect(publishProblemResponse.status).toBe(403);
    expect(
      ((await publishProblemResponse.json()) as { error: { code: string } }).error
        .code,
    ).toBe("OVERRIDE_FORBIDDEN");

    const publishProblemResponseOk = await setTeacherProblemStatus(
      request(`/api/v1/teacher/problems/${draftProblem.id}/status`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "PUBLISHED" }),
      }),
      { params: Promise.resolve({ id: draftProblem.id }) },
    );
    expect(publishProblemResponseOk.status).toBe(200);
    expect(await publishProblemResponseOk.json()).toMatchObject({
      data: { status: "PUBLISHED" },
    });

    await expectError(
      await setTeacherProblemStatus(
        request(`/api/v1/teacher/problems/${draftProblem.id}/status`, {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({ status: "DRAFT" }),
        }),
        { params: Promise.resolve({ id: draftProblem.id }) },
      ),
      403,
      "OVERRIDE_REQUIRED",
    );
  });

  it("requires and audits override reasons across super-admin routes", async () => {
    const world = await setupTeachingWorld();
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));

    // Admin assignment creation requires a lab and active lab state.
    await expectError(
      await createAdminAssignment(
        request("/api/v1/admin/assignments", {
          method: "POST",
          headers: jsonHeaders(),
          body: assignmentBody(),
        }),
      ),
      422,
      "VALIDATION_ERROR",
    );
    const adminAssignmentResponse = await createAdminAssignment(
      request("/api/v1/admin/assignments", {
        method: "POST",
        headers: jsonHeaders(),
        body: assignmentBody({
          title: "Admin API Assignment",
          labId: world.lab.id,
          batchIds: [world.batch.id],
        }),
      }),
    );
    expect(adminAssignmentResponse.status).toBe(201);
    const adminAssignment = (
      (await adminAssignmentResponse.json()) as { data: { id: string } }
    ).data;

    const readyProblem = await createProblemFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Admin API Ready Problem",
      templates: [{ language: "PYTHON", starterCode: "print(1)" }],
      testCases: [
        { input: "1", expectedOutput: "1", isHidden: false },
        { input: "2", expectedOutput: "2", isHidden: true },
      ],
    });
    const addQuestionResponse = await addAdminAssignmentQuestion(
      request(`/api/v1/admin/assignments/${adminAssignment.id}/questions`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ problemId: readyProblem.id, points: 10 }),
      }),
      { params: Promise.resolve({ id: adminAssignment.id }) },
    );
    expect(addQuestionResponse.status).toBe(201);

    await expectError(
      await publishAdminAssignment(
        request(`/api/v1/admin/assignments/${adminAssignment.id}/publish`, {
          method: "POST",
        }),
        { params: Promise.resolve({ id: adminAssignment.id }) },
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    const publishResponse = await publishAdminAssignment(
      request(`/api/v1/admin/assignments/${adminAssignment.id}/publish`, {
        method: "POST",
        headers: { origin: BASE },
      }),
      { params: Promise.resolve({ id: adminAssignment.id }) },
    );
    expect(publishResponse.status).toBe(200);
    expect(await publishResponse.json()).toMatchObject({
      data: { status: "PUBLISHED" },
    });

    // Locked assignment PATCH requires an override reason.
    await expectError(
      await updateAdminAssignment(
        request(`/api/v1/admin/assignments/${adminAssignment.id}`, {
          method: "PATCH",
          headers: jsonHeaders(),
          body: JSON.stringify({ title: "Admin API Override" }),
        }),
        { params: Promise.resolve({ id: adminAssignment.id }) },
      ),
      422,
      "OVERRIDE_REASON_REQUIRED",
    );
    await expectError(
      await updateAdminAssignment(
        request(`/api/v1/admin/assignments/${adminAssignment.id}`, {
          method: "PATCH",
          headers: jsonHeaders(),
          body: "{invalid-json",
        }),
        { params: Promise.resolve({ id: adminAssignment.id }) },
      ),
      400,
      "BAD_REQUEST",
    );
    const overrideResponse = await updateAdminAssignment(
      request(`/api/v1/admin/assignments/${adminAssignment.id}`, {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({
          title: "Admin API Override",
          overrideReason: "Correcting assignment details from lab request",
        }),
      }),
      { params: Promise.resolve({ id: adminAssignment.id }) },
    );
    expect(overrideResponse.status).toBe(200);
    expect(await overrideResponse.json()).toMatchObject({
      data: { title: "Admin API Override" },
    });
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: "ASSIGNMENT_OVERRIDE_UPDATED",
          entityId: adminAssignment.id,
        },
      }),
    ).not.toBeNull();

    // Unpublish requires JSON + override reason and is audited.
    await expectError(
      await unpublishAdminAssignment(
        request(`/api/v1/admin/assignments/${adminAssignment.id}/unpublish`, {
          method: "POST",
          headers: { origin: BASE, "content-type": "application/json" },
          body: "{}",
        }),
        { params: Promise.resolve({ id: adminAssignment.id }) },
      ),
      422,
      "VALIDATION_ERROR",
    );
    const unpublishResponse = await unpublishAdminAssignment(
      request(`/api/v1/admin/assignments/${adminAssignment.id}/unpublish`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({
          overrideReason: "Return assignment to draft for correction",
        }),
      }),
      { params: Promise.resolve({ id: adminAssignment.id }) },
    );
    expect(unpublishResponse.status).toBe(200);
    expect(await unpublishResponse.json()).toMatchObject({
      data: { status: "DRAFT" },
    });
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: "ASSIGNMENT_OVERRIDE_UNPUBLISHED",
          entityId: adminAssignment.id,
        },
      }),
    ).not.toBeNull();

    // Archive accepts an optional JSON body; empty body works.
    const archiveResponse = await archiveAdminAssignment(
      request(`/api/v1/admin/assignments/${adminAssignment.id}/archive`, {
        method: "POST",
        headers: { origin: BASE },
      }),
      { params: Promise.resolve({ id: adminAssignment.id }) },
    );
    expect(archiveResponse.status).toBe(200);
    expect(await archiveResponse.json()).toMatchObject({
      data: { status: "ARCHIVED" },
    });

    // Admin problem creation and override flow through routes.
    const publicProblemResponse = await createAdminProblem(
      request("/api/v1/admin/problems", {
        method: "POST",
        headers: jsonHeaders(),
        body: problemBody({
          title: "Admin API Public Problem",
          visibility: "PUBLIC",
        }),
      }),
    );
    expect(publicProblemResponse.status).toBe(201);
    expect(await publicProblemResponse.json()).toMatchObject({
      data: { visibility: "PUBLIC", labId: null },
    });

    const labProblemResponse = await createAdminProblem(
      request("/api/v1/admin/problems", {
        method: "POST",
        headers: jsonHeaders(),
        body: problemBody({
          title: "Admin API Lab Problem",
          visibility: "LAB",
          labId: world.lab.id,
        }),
      }),
    );
    expect(labProblemResponse.status).toBe(201);
    const labProblem = (
      (await labProblemResponse.json()) as {
        data: { id: string; testCases: Array<{ id: string }> };
      }
    ).data;

    const adminProblemsList = await getAdminProblems(
      request("/api/v1/admin/problems?visibility=LAB"),
    );
    expect(adminProblemsList.status).toBe(200);
    const adminProblemsPayload = (await adminProblemsList.json()) as {
      data: Array<{ id: string; visibility: string }>;
    };
    expect(adminProblemsPayload.data.map((item) => item.id)).toContain(
      labProblem.id,
    );
    expect(
      adminProblemsPayload.data.every((item) => item.visibility === "LAB"),
    ).toBe(true);

    const publishProblemResponse = await setAdminProblemStatus(
      request(`/api/v1/admin/problems/${labProblem.id}/status`, {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "PUBLISHED" }),
      }),
      { params: Promise.resolve({ id: labProblem.id }) },
    );
    expect(publishProblemResponse.status).toBe(200);

    await expectError(
      await updateAdminProblem(
        request(`/api/v1/admin/problems/${labProblem.id}`, {
          method: "PATCH",
          headers: jsonHeaders(),
          body: JSON.stringify({ title: "Admin API Locked Edit" }),
        }),
        { params: Promise.resolve({ id: labProblem.id }) },
      ),
      422,
      "OVERRIDE_REASON_REQUIRED",
    );
    const overrideProblemResponse = await updateAdminProblem(
      request(`/api/v1/admin/problems/${labProblem.id}`, {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({
          title: "Admin API Locked Edit",
          overrideReason: "Approved wording correction",
        }),
      }),
      { params: Promise.resolve({ id: labProblem.id }) },
    );
    expect(overrideProblemResponse.status).toBe(200);
    expect(await overrideProblemResponse.json()).toMatchObject({
      data: { title: "Admin API Locked Edit" },
    });
    expect(
      await prisma.auditLog.findFirst({
        where: {
          action: "PROBLEM_OVERRIDE_UPDATED",
          entityId: labProblem.id,
        },
      }),
    ).not.toBeNull();

    // Test case DELETE accepts an optional reason body.
    await expectError(
      await deleteAdminTestCase(
        request(
          `/api/v1/admin/problems/${labProblem.id}/test-cases/${labProblem.testCases[0]!.id}`,
          {
            method: "DELETE",
            headers: { origin: BASE },
          },
        ),
        {
          params: Promise.resolve({
            id: labProblem.id,
            testCaseId: labProblem.testCases[0]!.id,
          }),
        },
      ),
      422,
      "OVERRIDE_REASON_REQUIRED",
    );
    const deleteCaseResponse = await deleteAdminTestCase(
      request(
        `/api/v1/admin/problems/${labProblem.id}/test-cases/${labProblem.testCases[0]!.id}`,
        {
          method: "DELETE",
          headers: {
            origin: BASE,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            overrideReason: "Remove obsolete sample test case",
          }),
        },
      ),
      {
        params: Promise.resolve({
          id: labProblem.id,
          testCaseId: labProblem.testCases[0]!.id,
        }),
      },
    );
    expect(deleteCaseResponse.status).toBe(200);
    expect(await deleteCaseResponse.json()).toEqual({
      data: { id: labProblem.testCases[0]!.id },
    });
  });

  it("serves student assignment routes with hidden-test filtering and targeting", async () => {
    const world = await setupTeachingWorld();
    const batchB = await prisma.batch.create({
      data: {
        code: "2026-CSE-B",
        name: "CSE Batch B (API)",
        departmentId: world.department.id,
        admissionYear: 2026,
        entrySessionId: world.session.id,
      },
    });
    await addBatchToLab({
      labId: world.lab.id,
      batchId: batchB.id,
      academicSessionId: world.session.id,
      adminId: world.admin.user.id,
    });
    const student = await createStudentAccount({
      email: "student-api@test.local",
      name: "Student API",
      departmentId: world.department.id,
      semesterId: world.semester.id,
      batchId: world.batch.id,
      studentCode: "STU-2000",
      rollNumber: "26CS200",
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
      title: "Student API Problem",
      status: "PUBLISHED",
      templates: [{ language: "PYTHON", starterCode: "def solve():\n    pass\n" }],
      testCases: [
        {
          input: "visible-input\n",
          expectedOutput: "visible-output\n",
          explanation: "Visible example",
          isHidden: false,
        },
        {
          input: "hidden-secret-api\n",
          expectedOutput: "hidden-secret-output\n",
          explanation: "Hidden only",
          isHidden: true,
        },
      ],
    });
    const published = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Published API Assignment",
      status: "PUBLISHED",
      startAt: new Date("2026-12-01T00:00:00.000Z"),
      dueAt: new Date("2027-02-01T18:00:00.000Z"),
      batchIds: [world.batch.id],
      questions: [{ problemId: problem.id, points: 15, order: 1 }],
    });
    const draft = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft API Assignment",
      status: "DRAFT",
      batchIds: [world.batch.id],
    });
    const untargeted = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Untargeted API Assignment",
      status: "PUBLISHED",
      batchIds: [batchB.id],
    });

    loadCurrentUserMock.mockResolvedValue(sessionFor(student));
    const listResponse = await getStudentAssignments(
      request("/api/v1/student/assignments"),
    );
    expect(listResponse.status).toBe(200);
    const listPayload = (await listResponse.json()) as {
      data: Array<{ id: string; title: string }>;
      meta: { studentId: string; enrollments: number };
    };
    expect(listPayload.data.map((item) => item.id)).toEqual([published.id]);
    expect(listPayload.meta).toEqual({
      studentId: "STU-2000",
      enrollments: 1,
    });

    const detailResponse = await getStudentAssignment(
      request(`/api/v1/student/assignments/${published.id}`),
      { params: Promise.resolve({ id: published.id }) },
    );
    expect(detailResponse.status).toBe(200);
    const detailBody = (await detailResponse.text()).toString();
    expect(detailBody).not.toContain("hidden-secret-api");
    expect(detailBody).not.toContain("hidden-secret-output");
    expect(detailBody).not.toContain("isHidden");
    const detailPayload = JSON.parse(detailBody) as {
      data: {
        id: string;
        totalPoints: number;
        questions: Array<{
          problem: {
            testCases: Array<{ input: string }>;
            hiddenTestCount: number;
          };
        }>;
      };
    };
    expect(detailPayload.data).toMatchObject({
      id: published.id,
      totalPoints: 15,
    });
    expect(detailPayload.data.questions[0]?.problem.testCases).toEqual([
      expect.objectContaining({ input: "visible-input\n" }),
    ]);
    expect(detailPayload.data.questions[0]?.problem.hiddenTestCount).toBe(1);

    await expectError(
      await getStudentAssignment(
        request(`/api/v1/student/assignments/${draft.id}`),
        { params: Promise.resolve({ id: draft.id }) },
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getStudentAssignment(
        request(`/api/v1/student/assignments/${untargeted.id}`),
        { params: Promise.resolve({ id: untargeted.id }) },
      ),
      404,
      "NOT_FOUND",
    );
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    await expectError(
      await getStudentAssignment(
        request(`/api/v1/student/assignments/${published.id}`),
        { params: Promise.resolve({ id: published.id }) },
      ),
      403,
      "FORBIDDEN",
    );
  });
});
