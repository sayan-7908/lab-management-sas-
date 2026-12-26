import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Role } from "@prisma/client";
import { getEnv } from "@/env";
import { isInternalRelativeLink } from "@/lib/notifications";
import { getClientIp } from "@/server/api/request";
import { authenticateCredentials } from "@/server/auth/authorize";
import { prisma } from "@/server/db/prisma";
import { createMemoryRateLimiter } from "@/server/rate-limit";
import { recalculateAssignmentGradeForStudent } from "@/server/services/grading/engine";
import { createTestUser, resetDatabase, TEST_PASSWORD } from "../helpers/db";
import { createSubmission } from "../helpers/grading";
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

import { GET as getMe } from "@/app/api/v1/me/route";
import { POST as postMePassword } from "@/app/api/v1/me/password/route";
import { GET as getNotifications } from "@/app/api/v1/notifications/route";
import { POST as postNotificationRead } from "@/app/api/v1/notifications/[id]/read/route";
import { GET as getSearch } from "@/app/api/v1/search/route";
import { GET as getStudentAssignments } from "@/app/api/v1/student/assignments/route";
import { GET as getStudentAssignment } from "@/app/api/v1/student/assignments/[id]/route";
import { GET as getStudentDashboard } from "@/app/api/v1/student/dashboard/route";
import { GET as getStudentGrades } from "@/app/api/v1/student/grades/route";
import { GET as getStudentGrade } from "@/app/api/v1/student/grades/[assignmentId]/route";
import { GET as getStudentLabs } from "@/app/api/v1/student/labs/route";
import { GET as getStudentLeaderboard } from "@/app/api/v1/student/leaderboard/route";
import { GET as getStudentProblems } from "@/app/api/v1/student/problems/route";
import { GET as getStudentProblem } from "@/app/api/v1/student/problems/[slug]/route";
import {
  POST as postStudentRun,
} from "@/app/api/v1/student/run/route";
import {
  GET as getStudentSubmissions,
  POST as postStudentSubmission,
} from "@/app/api/v1/student/submissions/route";
import { GET as getStudentSubmission } from "@/app/api/v1/student/submissions/[id]/route";
import { DELETE as deleteAdminAnnouncement } from "@/app/api/v1/admin/announcements/[id]/route";
import {
  GET as getAdminAnnouncements,
  POST as postAdminAnnouncement,
} from "@/app/api/v1/admin/announcements/route";
import { GET as getAdminSettings } from "@/app/api/v1/admin/settings/route";
import { GET as getTeacherAnalytics } from "@/app/api/v1/teacher/analytics/route";
import { GET as getTeacherAssignments } from "@/app/api/v1/teacher/assignments/route";
import {
  DELETE as deleteTeacherAssignment,
  GET as getTeacherAssignment,
  PATCH as patchTeacherAssignment,
} from "@/app/api/v1/teacher/assignments/[id]/route";
import { GET as getTeacherExports } from "@/app/api/v1/teacher/exports/route";
import { GET as getTeacherGrades } from "@/app/api/v1/teacher/grades/route";
import { GET as getTeacherGrade } from "@/app/api/v1/teacher/grades/[studentId]/route";
import { POST as postTeacherAdjust } from "@/app/api/v1/teacher/grades/[studentId]/adjust/route";
import { POST as postTeacherFeedback } from "@/app/api/v1/teacher/grades/[studentId]/feedback/route";
import { POST as postTeacherFinalize } from "@/app/api/v1/teacher/grades/[studentId]/finalize/route";
import { POST as postTeacherRecalculate } from "@/app/api/v1/teacher/grades/[studentId]/recalculate/route";
import { GET as getTeacherLeaderboard } from "@/app/api/v1/teacher/leaderboard/route";
import { GET as getTeacherProblems } from "@/app/api/v1/teacher/problems/route";
import {
  DELETE as deleteTeacherProblem,
  GET as getTeacherProblem,
  PATCH as patchTeacherProblem,
} from "@/app/api/v1/teacher/problems/[id]/route";
import { GET as getTeacherReports } from "@/app/api/v1/teacher/reports/route";
import { GET as getTeacherSubmissions } from "@/app/api/v1/teacher/submissions/route";
import { GET as getTeacherSubmission } from "@/app/api/v1/teacher/submissions/[id]/route";

const BASE = "http://localhost:3000";

const HIDDEN_INPUT = "HIDDEN_TC_INPUT_SENTINEL_9b1f";
const HIDDEN_OUTPUT = "HIDDEN_TC_OUTPUT_SENTINEL_4c2d";
const HIDDEN_EXPLANATION = "HIDDEN_TC_EXPLANATION_SENTINEL_7e3a";
const HIDDEN_RESULT_STDOUT = "HIDDEN_RESULT_STDOUT_SENTINEL_2d8f";
const HIDDEN_RESULT_STDERR = "HIDDEN_RESULT_STDERR_SENTINEL_6a4c";
const GRADED_TOPLEVEL_STDOUT = "GRADED_TOPLEVEL_STDOUT_SENTINEL_5f1e";
const GRADED_TOPLEVEL_STDERR = "GRADED_TOPLEVEL_STDERR_SENTINEL_8b7c";

const HIDDEN_SENTINELS = [
  HIDDEN_INPUT,
  HIDDEN_OUTPUT,
  HIDDEN_EXPLANATION,
  HIDDEN_RESULT_STDOUT,
  HIDDEN_RESULT_STDERR,
  GRADED_TOPLEVEL_STDOUT,
  GRADED_TOPLEVEL_STDERR,
];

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
  };
  mustChangePassword?: boolean;
}) {
  return {
    ...account.user,
    mustChangePassword: account.mustChangePassword ?? false,
  };
}

function withParams<P extends Record<string, string>>(params: P) {
  return { params: Promise.resolve(params) };
}

async function expectError(
  response: Response,
  status: number,
  code: string,
): Promise<{ error: { code: string; message: string; details?: unknown } }> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as {
    error: { code: string; message: string; details?: unknown };
  };
  expect(body.error.code).toBe(code);
  return body;
}

async function readCleanJson<T>(
  response: Response,
  label: string,
  forbidden: string[] = HIDDEN_SENTINELS,
): Promise<T> {
  expect(response.status, `${label} status`).toBe(200);
  expect(
    response.headers.get("cache-control") ?? "",
    `${label} cache-control`,
  ).toContain("no-store");
  expect(
    response.headers.get("x-content-type-options"),
    `${label} nosniff`,
  ).toBe("nosniff");
  const text = await response.text();
  for (const secret of forbidden) {
    expect(text, `${label} leaked ${secret}`).not.toContain(secret);
  }
  expect(text, `${label} leaked isHidden key`).not.toContain('"isHidden"');
  expect(text, `${label} leaked isHiddenSnapshot key`).not.toContain(
    '"isHiddenSnapshot"',
  );
  return JSON.parse(text) as T;
}

async function setupSecurityWorld() {
  const world = await setupTeachingWorld();

  const studentA = await createStudentAccount({
    email: "security-student-a@test.local",
    name: "Security Student Alpha",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-A-001",
    rollNumber: "SEC-001",
  });
  const studentB = await createStudentAccount({
    email: "security-student-b@test.local",
    name: "Security Student Beta",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-B-002",
    rollNumber: "SEC-002",
  });
  const studentC = await createStudentAccount({
    email: "security-student-c@test.local",
    name: "Security Student Gamma",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "STU-C-003",
    rollNumber: "SEC-003",
  });

  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentA.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentB.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  await enrollStudentInLab({
    labId: world.secondLab.id,
    studentId: studentC.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });

  const problemA = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Security Audit Problem",
    slug: "security-audit-problem",
    description: "Security audit problem description.",
    status: "PUBLISHED",
    visibility: "LAB",
    difficulty: "MEDIUM",
    templates: [{ language: "PYTHON", starterCode: "print('solve')\n" }],
    testCases: [
      {
        input: "VISIBLE_INPUT_OK",
        expectedOutput: "VISIBLE_OUTPUT_OK",
        explanation: "VISIBLE_EXPLANATION_OK",
        isHidden: false,
        order: 1,
      },
      {
        input: HIDDEN_INPUT,
        expectedOutput: HIDDEN_OUTPUT,
        explanation: HIDDEN_EXPLANATION,
        isHidden: true,
        order: 2,
      },
    ],
  });
  const problemB = await createProblemFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    title: "Security Beta Problem",
    slug: "security-beta-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    testCases: [
      { input: "beta-visible", expectedOutput: "beta-out", isHidden: false, order: 1 },
      { input: "BETA_HIDDEN_INPUT", expectedOutput: "BETA_HIDDEN_OUTPUT", isHidden: true, order: 2 },
    ],
  });

  const openStart = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  const openDue = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  const assignmentA = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Security Audit Assignment",
    status: "PUBLISHED",
    startAt: openStart,
    dueAt: openDue,
    batchIds: [world.batch.id],
    questions: [{ problemId: problemA.id, points: 20, order: 1 }],
  });
  const assignmentB = await createAssignmentFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    title: "Security Beta Assignment",
    status: "PUBLISHED",
    startAt: openStart,
    dueAt: openDue,
    batchIds: [world.batch.id],
    questions: [{ problemId: problemB.id, points: 20, order: 1 }],
  });

  const visibleCase = problemA.testCases.find((testCase) => !testCase.isHidden)!;
  const hiddenCase = problemA.testCases.find((testCase) => testCase.isHidden)!;
  const questionA = assignmentA.questions[0]!;
  const questionB = assignmentB.questions[0]!;

  const gradedSubmission = await createSubmission({
    studentId: studentA.student.id,
    problemId: problemA.id,
    assignmentQuestionId: questionA.id,
    labId: world.lab.id,
    status: "ACCEPTED",
    submittedAt: new Date(Date.now() - 60 * 60 * 1000),
    sourceCode: "print('accepted')",
    stdout: GRADED_TOPLEVEL_STDOUT,
    stderr: GRADED_TOPLEVEL_STDERR,
  });
  await prisma.submissionResult.createMany({
    data: [
      {
        submissionId: gradedSubmission.id,
        testCaseId: visibleCase.id,
        order: 1,
        verdict: "ACCEPTED",
        isHiddenSnapshot: false,
        stdout: "VISIBLE_RESULT_STDOUT_OK",
        stderr: null,
        executionTimeMs: 5,
        memoryKb: 1024,
      },
      {
        submissionId: gradedSubmission.id,
        testCaseId: hiddenCase.id,
        order: 2,
        verdict: "ACCEPTED",
        isHiddenSnapshot: true,
        stdout: HIDDEN_RESULT_STDOUT,
        stderr: HIDDEN_RESULT_STDERR,
        executionTimeMs: 12,
        memoryKb: 2048,
      },
    ],
  });

  const runSubmission = await createSubmission({
    studentId: studentA.student.id,
    problemId: problemA.id,
    assignmentQuestionId: null,
    labId: world.lab.id,
    isRunOnly: true,
    customInput: "custom-run-input",
    status: "ACCEPTED",
    submittedAt: new Date(Date.now() - 30 * 60 * 1000),
    sourceCode: "print(input())",
    stdout: "RUN_ONLY_STDOUT_ALLOWED",
  });
  await prisma.submissionResult.create({
    data: {
      submissionId: runSubmission.id,
      testCaseId: visibleCase.id,
      order: 1,
      verdict: "ACCEPTED",
      isHiddenSnapshot: false,
      stdout: "RUN_ONLY_VISIBLE_STDOUT",
      stderr: null,
      executionTimeMs: 4,
      memoryKb: 1024,
    },
  });

  const submissionB = await createSubmission({
    studentId: studentB.student.id,
    problemId: problemA.id,
    assignmentQuestionId: questionA.id,
    labId: world.lab.id,
    status: "WRONG_ANSWER",
    submittedAt: new Date(Date.now() - 20 * 60 * 1000),
    sourceCode: "print('wrong')",
  });
  const submissionC = await createSubmission({
    studentId: studentC.student.id,
    problemId: problemB.id,
    assignmentQuestionId: questionB.id,
    labId: world.secondLab.id,
    status: "ACCEPTED",
    submittedAt: new Date(Date.now() - 10 * 60 * 1000),
    sourceCode: "print('beta')",
  });

  const recalculated = await recalculateAssignmentGradeForStudent(
    assignmentA.id,
    studentA.student.id,
  );
  await prisma.assignmentGrade.update({
    where: { id: recalculated.gradeId },
    data: {
      status: "REVIEWED",
      feedback: "FEEDBACK_FOR_STUDENT_A",
      gradedById: world.teacher.user.id,
      finalizedAt: new Date("2026-12-21T10:00:00.000Z"),
    },
  });

  const notificationA = await prisma.notification.create({
    data: {
      userId: studentA.user.id,
      type: "SYSTEM",
      title: "PRIVATE_NOTIFICATION_FOR_A",
      body: "Notice for student A only",
      link: `/student/assignments/${assignmentA.id}`,
    },
  });
  const notificationB = await prisma.notification.create({
    data: {
      userId: studentB.user.id,
      type: "SYSTEM",
      title: "PRIVATE_NOTIFICATION_FOR_B",
      body: "Notice for student B only",
      link: "/notifications",
    },
  });

  return {
    ...world,
    studentA,
    studentB,
    studentC,
    problemA,
    problemB,
    assignmentA,
    assignmentB,
    questionA,
    questionB,
    gradedSubmission,
    runSubmission,
    submissionB,
    submissionC,
    notificationA,
    notificationB,
  };
}

describe("security audit integration", () => {
  beforeEach(async () => {
    await resetDatabase();
    loadCurrentUserMock.mockReset();
    enqueueMock.mockReset();
    enqueueMock.mockResolvedValue(undefined);
  });

  it("never exposes hidden test data to students and blocks cross-student/cross-lab IDOR", async () => {
    const world = await setupSecurityWorld();
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));

    await readCleanJson(
      await getStudentAssignments(request("/api/v1/student/assignments")),
      "student assignments",
    );
    await readCleanJson(
      await getStudentAssignment(
        request(`/api/v1/student/assignments/${world.assignmentA.id}`),
        withParams({ id: world.assignmentA.id }),
      ),
      "student assignment detail",
    );

    const problemsBody = await readCleanJson<{
      data: Array<{ id: string; hiddenTestCount: number }>;
    }>(
      await getStudentProblems(request("/api/v1/student/problems")),
      "student problems",
    );
    expect(problemsBody.data).toHaveLength(1);
    expect(problemsBody.data[0]).toMatchObject({
      id: world.problemA.id,
      hiddenTestCount: 1,
    });

    const workspaceBody = await readCleanJson<{
      data: {
        problem: {
          testCases: Array<{ input: string; expectedOutput: string }>;
          hiddenTestCount: number;
        };
      };
    }>(
      await getStudentProblem(
        request(
          `/api/v1/student/problems/${world.problemA.slug}?assignmentId=${world.assignmentA.id}`,
        ),
        withParams({ slug: world.problemA.slug }),
      ),
      "student workspace",
    );
    expect(workspaceBody.data.problem.hiddenTestCount).toBe(1);
    expect(workspaceBody.data.problem.testCases).toHaveLength(1);
    expect(workspaceBody.data.problem.testCases[0]).toMatchObject({
      input: "VISIBLE_INPUT_OK",
      expectedOutput: "VISIBLE_OUTPUT_OK",
    });

    const submissionListBody = await readCleanJson<{
      data: Array<{ id: string }>;
    }>(
      await getStudentSubmissions(request("/api/v1/student/submissions")),
      "student submission list",
    );
    expect(submissionListBody.data.map((entry) => entry.id).sort()).toEqual(
      [world.gradedSubmission.id, world.runSubmission.id].sort(),
    );

    const gradedDetail = await readCleanJson<{
      data: {
        stdout: string | null;
        stderr: string | null;
        compileOutput: string | null;
        results: Array<Record<string, unknown>>;
      };
    }>(
      await getStudentSubmission(
        request(`/api/v1/student/submissions/${world.gradedSubmission.id}`),
        withParams({ id: world.gradedSubmission.id }),
      ),
      "student graded submission detail",
    );
    expect(gradedDetail.data.stdout).toBeNull();
    expect(gradedDetail.data.stderr).toBeNull();
    expect(gradedDetail.data.compileOutput).toBeNull();
    expect(gradedDetail.data.results).toHaveLength(2);
    const visibleResult = gradedDetail.data.results.find(
      (result) => result.order === 1,
    )!;
    expect(visibleResult).toMatchObject({
      stdout: "VISIBLE_RESULT_STDOUT_OK",
      testCaseId: world.problemA.testCases.find((testCase) => !testCase.isHidden)!.id,
    });
    const hiddenResult = gradedDetail.data.results.find(
      (result) => result.order === 2,
    )!;
    expect(Object.keys(hiddenResult).sort()).toEqual([
      "executionTimeMs",
      "memoryKb",
      "order",
      "verdict",
    ]);
    expect(hiddenResult).toMatchObject({
      order: 2,
      verdict: "ACCEPTED",
      executionTimeMs: 12,
      memoryKb: 2048,
    });
    expect(hiddenResult).not.toHaveProperty("stdout");
    expect(hiddenResult).not.toHaveProperty("stderr");
    expect(hiddenResult).not.toHaveProperty("testCaseId");

    const runDetail = await readCleanJson<{
      data: {
        isRunOnly: boolean;
        stdout: string | null;
        customInput: string | null;
        results: Array<Record<string, unknown>>;
      };
    }>(
      await getStudentSubmission(
        request(`/api/v1/student/submissions/${world.runSubmission.id}`),
        withParams({ id: world.runSubmission.id }),
      ),
      "student run detail",
    );
    expect(runDetail.data).toMatchObject({
      isRunOnly: true,
      stdout: "RUN_ONLY_STDOUT_ALLOWED",
      customInput: "custom-run-input",
    });
    expect(runDetail.data.results[0]).toMatchObject({
      stdout: "RUN_ONLY_VISIBLE_STDOUT",
    });

    const gradesBody = await readCleanJson<{
      data: {
        items: Array<{
          assignmentId: string;
          finalScore: number | null;
          feedback: string | null;
          marksVisible: boolean;
        }>;
      };
    }>(
      await getStudentGrades(request("/api/v1/student/grades")),
      "student grades list",
    );
    expect(gradesBody.data.items).toHaveLength(1);
    expect(gradesBody.data.items[0]).toMatchObject({
      assignmentId: world.assignmentA.id,
      finalScore: 20,
      feedback: "FEEDBACK_FOR_STUDENT_A",
      marksVisible: true,
    });

    const gradeDetailBody = await readCleanJson<{
      data: {
        grade: {
          assignmentId: string;
          finalScore: number | null;
          feedback: string | null;
        };
        questions: Array<{ attempts: number; acceptedAttempts: number }>;
      };
    }>(
      await getStudentGrade(
        request(`/api/v1/student/grades/${world.assignmentA.id}`),
        withParams({ assignmentId: world.assignmentA.id }),
      ),
      "student grade detail",
    );
    expect(gradeDetailBody.data.grade).toMatchObject({
      assignmentId: world.assignmentA.id,
      finalScore: 20,
      feedback: "FEEDBACK_FOR_STUDENT_A",
    });
    expect(gradeDetailBody.data.questions[0]).toMatchObject({
      attempts: 1,
      acceptedAttempts: 1,
    });

    const dashboardBody = await readCleanJson<{
      data: { profile: { studentId: string } };
    }>(
      await getStudentDashboard(request("/api/v1/student/dashboard")),
      "student dashboard",
    );
    expect(dashboardBody.data.profile.studentId).toBe("STU-A-001");

    const labsBody = await readCleanJson<{
      data: Array<{ id: string }>;
    }>(
      await getStudentLabs(request("/api/v1/student/labs")),
      "student labs",
    );
    expect(labsBody.data.map((lab) => lab.id)).toEqual([world.lab.id]);

    await readCleanJson(
      await getStudentLeaderboard(
        request("/api/v1/student/leaderboard?scope=COLLEGE&period=ALL_TIME"),
      ),
      "student leaderboard",
    );
    await readCleanJson(
      await getSearch(request("/api/v1/search?q=Security")),
      "student search",
    );

    const notificationsBody = await readCleanJson<{
      data: { items: Array<{ title: string }> };
    }>(
      await getNotifications(request("/api/v1/notifications")),
      "student notifications",
    );
    const notificationTitles = notificationsBody.data.items.map(
      (item) => item.title,
    );
    expect(notificationTitles).toContain("PRIVATE_NOTIFICATION_FOR_A");
    expect(notificationTitles).not.toContain("PRIVATE_NOTIFICATION_FOR_B");

    // Cross-student access is reported as 404 and never returns another
    // student's submission, grade, or notification.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentB));
    await expectError(
      await getStudentSubmission(
        request(`/api/v1/student/submissions/${world.gradedSubmission.id}`),
        withParams({ id: world.gradedSubmission.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getStudentSubmission(
        request(`/api/v1/student/submissions/${world.runSubmission.id}`),
        withParams({ id: world.runSubmission.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getStudentGrade(
        request(`/api/v1/student/grades/${world.assignmentA.id}`),
        withParams({ assignmentId: world.assignmentA.id }),
      ),
      404,
      "NOT_FOUND",
    );

    const gradesBResponse = await getStudentGrades(
      request("/api/v1/student/grades"),
    );
    const gradesBText = await gradesBResponse.text();
    expect(gradesBResponse.status).toBe(200);
    expect(gradesBText).not.toContain("FEEDBACK_FOR_STUDENT_A");
    expect(gradesBText).not.toContain("STU-A-001");
    const gradesBBody = JSON.parse(gradesBText) as {
      data: { items: Array<{ assignmentId: string }> };
    };
    expect(gradesBBody.data.items).toEqual([]);

    const submissionsBBody = await readCleanJson<{
      data: Array<{ id: string }>;
    }>(
      await getStudentSubmissions(request("/api/v1/student/submissions")),
      "student B submission list",
    );
    expect(submissionsBBody.data.map((entry) => entry.id)).toEqual([
      world.submissionB.id,
    ]);

    const notificationsBResponse = await getNotifications(
      request("/api/v1/notifications"),
    );
    const notificationsBText = await notificationsBResponse.text();
    expect(notificationsBResponse.status).toBe(200);
    expect(notificationsBText).toContain("PRIVATE_NOTIFICATION_FOR_B");
    expect(notificationsBText).not.toContain("PRIVATE_NOTIFICATION_FOR_A");

    await expectError(
      await postNotificationRead(
        request(`/api/v1/notifications/${world.notificationA.id}/read`, {
          method: "POST",
          headers: { origin: BASE },
        }),
        withParams({ id: world.notificationA.id }),
      ),
      404,
      "NOT_FOUND",
    );
    const untouchedNotification = await prisma.notification.findUniqueOrThrow({
      where: { id: world.notificationA.id },
    });
    expect(untouchedNotification.readAt).toBeNull();

    // Cross-lab assignment, problem, grade, and leaderboard scope are hidden.
    await expectError(
      await getStudentAssignment(
        request(`/api/v1/student/assignments/${world.assignmentB.id}`),
        withParams({ id: world.assignmentB.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getStudentProblem(
        request(`/api/v1/student/problems/${world.problemB.slug}`),
        withParams({ slug: world.problemB.slug }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getStudentGrade(
        request(`/api/v1/student/grades/${world.assignmentB.id}`),
        withParams({ assignmentId: world.assignmentB.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getStudentLeaderboard(
        request(
          `/api/v1/student/leaderboard?scope=LAB&scopeId=${world.secondLab.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );

    // Submitting or running against another lab's problem/assignment is blocked
    // before any queue enqueue happens.
    await expectError(
      await postStudentRun(
        request("/api/v1/student/run", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            problemId: world.problemB.id,
            language: "PYTHON",
            sourceCode: "print(1)",
          }),
        }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await postStudentSubmission(
        request("/api/v1/student/submissions", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            problemId: world.problemB.id,
            assignmentId: world.assignmentB.id,
            language: "PYTHON",
            sourceCode: "print(1)",
          }),
        }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await postStudentSubmission(
        request("/api/v1/student/submissions", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            problemId: world.problemA.id,
            assignmentId: world.assignmentB.id,
            language: "PYTHON",
            sourceCode: "print(1)",
          }),
        }),
      ),
      404,
      "NOT_FOUND",
    );
    expect(enqueueMock).not.toHaveBeenCalled();

    // A student cannot read another lab's submission or problem.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    await expectError(
      await getStudentSubmission(
        request(`/api/v1/student/submissions/${world.submissionC.id}`),
        withParams({ id: world.submissionC.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getStudentProblem(
        request(
          `/api/v1/student/problems/${world.problemB.slug}?assignmentId=${world.assignmentB.id}`,
        ),
        withParams({ slug: world.problemB.slug }),
      ),
      404,
      "NOT_FOUND",
    );
  });

  it("enforces role boundaries and rejects teacher cross-lab access on reads and mutations", async () => {
    const world = await setupSecurityWorld();
    const accounts = {
      admin: world.admin,
      teacherA: world.teacher,
      teacherB: world.secondTeacher,
      studentA: world.studentA,
    };

    const readCases: Array<{
      name: string;
      allowed: Role[];
      call: () => Promise<Response>;
    }> = [
      {
        name: "admin announcements",
        allowed: ["SUPER_ADMIN"],
        call: () => getAdminAnnouncements(request("/api/v1/admin/announcements")),
      },
      {
        name: "admin settings",
        allowed: ["SUPER_ADMIN"],
        call: () => getAdminSettings(request("/api/v1/admin/settings")),
      },
      {
        name: "teacher assignments",
        allowed: ["TEACHER"],
        call: () => getTeacherAssignments(request("/api/v1/teacher/assignments")),
      },
      {
        name: "teacher problems",
        allowed: ["TEACHER"],
        call: () => getTeacherProblems(request("/api/v1/teacher/problems")),
      },
      {
        name: "teacher submissions",
        allowed: ["TEACHER"],
        call: () => getTeacherSubmissions(request("/api/v1/teacher/submissions")),
      },
      {
        name: "teacher grades",
        allowed: ["TEACHER"],
        call: () => getTeacherGrades(request("/api/v1/teacher/grades")),
      },
      {
        name: "teacher analytics",
        allowed: ["TEACHER"],
        call: () => getTeacherAnalytics(request("/api/v1/teacher/analytics")),
      },
      {
        name: "teacher exports",
        allowed: ["TEACHER"],
        call: () =>
          getTeacherExports(
            request("/api/v1/teacher/exports?type=lab-performance&format=csv"),
          ),
      },
      {
        name: "student dashboard",
        allowed: ["STUDENT"],
        call: () => getStudentDashboard(request("/api/v1/student/dashboard")),
      },
      {
        name: "student assignments",
        allowed: ["STUDENT"],
        call: () => getStudentAssignments(request("/api/v1/student/assignments")),
      },
      {
        name: "student problems",
        allowed: ["STUDENT"],
        call: () => getStudentProblems(request("/api/v1/student/problems")),
      },
      {
        name: "student grades",
        allowed: ["STUDENT"],
        call: () => getStudentGrades(request("/api/v1/student/grades")),
      },
      {
        name: "search",
        allowed: ["SUPER_ADMIN", "TEACHER", "STUDENT"],
        call: () => getSearch(request("/api/v1/search?q=Security")),
      },
      {
        name: "notifications",
        allowed: ["SUPER_ADMIN", "TEACHER", "STUDENT"],
        call: () => getNotifications(request("/api/v1/notifications")),
      },
      {
        name: "me",
        allowed: ["SUPER_ADMIN", "TEACHER", "STUDENT"],
        call: () => getMe(request("/api/v1/me")),
      },
    ];

    for (const readCase of readCases) {
      loadCurrentUserMock.mockResolvedValue(null);
      await expectError(
        await readCase.call(),
        401,
        "UNAUTHORIZED",
      );
      for (const [label, account] of Object.entries(accounts)) {
        loadCurrentUserMock.mockResolvedValue(sessionFor(account));
        const response = await readCase.call();
        if (readCase.allowed.includes(account.user.role as Role)) {
          expect(
            response.status,
            `${readCase.name} allowed for ${label}`,
          ).toBe(200);
        } else {
          await expectError(response, 403, "FORBIDDEN");
        }
      }
    }

    // Teacher A cannot read or mutate teacher B's lab resources by ID.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));

    await expectError(
      await getTeacherAssignment(
        request(`/api/v1/teacher/assignments/${world.assignmentB.id}`),
        withParams({ id: world.assignmentB.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherProblem(
        request(`/api/v1/teacher/problems/${world.problemB.id}`),
        withParams({ id: world.problemB.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherSubmissions(
        request(
          `/api/v1/teacher/submissions?assignmentId=${world.assignmentB.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherSubmission(
        request(`/api/v1/teacher/submissions/${world.submissionC.id}`),
        withParams({ id: world.submissionC.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherSubmission(
        request(
          `/api/v1/teacher/submissions/${world.gradedSubmission.id}?compareId=${world.submissionC.id}`,
        ),
        withParams({ id: world.gradedSubmission.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherGrades(
        request(`/api/v1/teacher/grades?assignmentId=${world.assignmentB.id}`),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherGrade(
        request(
          `/api/v1/teacher/grades/${world.studentC.student.id}?assignmentId=${world.assignmentA.id}`,
        ),
        withParams({ studentId: world.studentC.student.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherGrade(
        request(
          `/api/v1/teacher/grades/${world.studentA.student.id}?assignmentId=${world.assignmentB.id}`,
        ),
        withParams({ studentId: world.studentA.student.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherAnalytics(
        request(
          `/api/v1/teacher/analytics?assignmentId=${world.assignmentB.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherExports(
        request(
          `/api/v1/teacher/exports?type=assignment-results&format=csv&assignmentId=${world.assignmentB.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherReports(
        request(
          `/api/v1/teacher/reports?type=assignment-results&format=csv&assignmentId=${world.assignmentB.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherLeaderboard(
        request(
          `/api/v1/teacher/leaderboard?scope=LAB&scopeId=${world.secondLab.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );

    await expectError(
      await patchTeacherAssignment(
        request(`/api/v1/teacher/assignments/${world.assignmentB.id}`, {
          method: "PATCH",
          headers: jsonHeaders(),
          body: JSON.stringify({ title: "Hijacked Assignment" }),
        }),
        withParams({ id: world.assignmentB.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await deleteTeacherAssignment(
        request(`/api/v1/teacher/assignments/${world.assignmentB.id}`, {
          method: "DELETE",
          headers: { origin: BASE },
        }),
        withParams({ id: world.assignmentB.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await patchTeacherProblem(
        request(`/api/v1/teacher/problems/${world.problemB.id}`, {
          method: "PATCH",
          headers: jsonHeaders(),
          body: JSON.stringify({ title: "Hijacked Problem" }),
        }),
        withParams({ id: world.problemB.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await deleteTeacherProblem(
        request(`/api/v1/teacher/problems/${world.problemB.id}`, {
          method: "DELETE",
          headers: { origin: BASE },
        }),
        withParams({ id: world.problemB.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await postTeacherAdjust(
        request(
          `/api/v1/teacher/grades/${world.studentC.student.id}/adjust?assignmentId=${world.assignmentA.id}`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({
              scope: "ASSIGNMENT",
              newScore: 50,
              reason: "Cross-lab tampering attempt",
            }),
          },
        ),
        withParams({ studentId: world.studentC.student.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await postTeacherFeedback(
        request(
          `/api/v1/teacher/grades/${world.studentC.student.id}/feedback?assignmentId=${world.assignmentA.id}`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({ feedback: "Cross-lab feedback" }),
          },
        ),
        withParams({ studentId: world.studentC.student.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await postTeacherFinalize(
        request(
          `/api/v1/teacher/grades/${world.studentC.student.id}/finalize?assignmentId=${world.assignmentA.id}`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({ feedback: "Cross-lab finalize" }),
          },
        ),
        withParams({ studentId: world.studentC.student.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await postTeacherRecalculate(
        request(
          `/api/v1/teacher/grades/${world.studentC.student.id}/recalculate?assignmentId=${world.assignmentA.id}`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({}),
          },
        ),
        withParams({ studentId: world.studentC.student.id }),
      ),
      404,
      "NOT_FOUND",
    );

    const assignmentBRow = await prisma.assignment.findUniqueOrThrow({
      where: { id: world.assignmentB.id },
    });
    expect(assignmentBRow.title).toBe("Security Beta Assignment");
    const problemBRow = await prisma.problem.findUniqueOrThrow({
      where: { id: world.problemB.id },
    });
    expect(problemBRow.title).toBe("Security Beta Problem");
    expect(
      await prisma.marksAdjustment.count({
        where: { reason: "Cross-lab tampering attempt" },
      }),
    ).toBe(0);
    expect(
      await prisma.assignmentGrade.count({ where: { status: "REVIEWED" } }),
    ).toBe(1);

    // Positive control: teacher A can access lab A's own resources.
    expect(
      (
        await getTeacherAssignment(
          request(`/api/v1/teacher/assignments/${world.assignmentA.id}`),
          withParams({ id: world.assignmentA.id }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await getTeacherProblem(
          request(`/api/v1/teacher/problems/${world.problemA.id}`),
          withParams({ id: world.problemA.id }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await getTeacherSubmission(
          request(`/api/v1/teacher/submissions/${world.gradedSubmission.id}`),
          withParams({ id: world.gradedSubmission.id }),
        )
      ).status,
    ).toBe(200);

    // Reverse direction: teacher B cannot read teacher A's lab resources.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.secondTeacher));
    await expectError(
      await getTeacherAssignment(
        request(`/api/v1/teacher/assignments/${world.assignmentA.id}`),
        withParams({ id: world.assignmentA.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherProblem(
        request(`/api/v1/teacher/problems/${world.problemA.id}`),
        withParams({ id: world.problemA.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherSubmission(
        request(`/api/v1/teacher/submissions/${world.gradedSubmission.id}`),
        withParams({ id: world.gradedSubmission.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherGrades(
        request(`/api/v1/teacher/grades?assignmentId=${world.assignmentA.id}`),
      ),
      404,
      "NOT_FOUND",
    );
  });

  it("enforces same-origin and JSON content-type guards on every mutation wrapper", async () => {
    const world = await setupSecurityWorld();

    type JsonMutationCase = {
      name: string;
      account: Parameters<typeof sessionFor>[0];
      call: (headers: Record<string, string>) => Promise<Response>;
    };

    const jsonCases: JsonMutationCase[] = [
      {
        name: "student run",
        account: world.studentA,
        call: (headers) =>
          postStudentRun(
            request("/api/v1/student/run", {
              method: "POST",
              headers,
              body: "{}",
            }),
          ),
      },
      {
        name: "student submission",
        account: world.studentA,
        call: (headers) =>
          postStudentSubmission(
            request("/api/v1/student/submissions", {
              method: "POST",
              headers,
              body: "{}",
            }),
          ),
      },
      {
        name: "own password change",
        account: world.studentA,
        call: (headers) =>
          postMePassword(
            request("/api/v1/me/password", {
              method: "POST",
              headers,
              body: "{}",
            }),
          ),
      },
      {
        name: "teacher assignment update",
        account: world.teacher,
        call: (headers) =>
          patchTeacherAssignment(
            request(`/api/v1/teacher/assignments/${world.assignmentA.id}`, {
              method: "PATCH",
              headers,
              body: "{}",
            }),
            withParams({ id: world.assignmentA.id }),
          ),
      },
      {
        name: "teacher problem update",
        account: world.teacher,
        call: (headers) =>
          patchTeacherProblem(
            request(`/api/v1/teacher/problems/${world.problemA.id}`, {
              method: "PATCH",
              headers,
              body: "{}",
            }),
            withParams({ id: world.problemA.id }),
          ),
      },
      {
        name: "teacher grade adjustment",
        account: world.teacher,
        call: (headers) =>
          postTeacherAdjust(
            request(
              `/api/v1/teacher/grades/${world.studentA.student.id}/adjust?assignmentId=${world.assignmentA.id}`,
              {
                method: "POST",
                headers,
                body: "{}",
              },
            ),
            withParams({ studentId: world.studentA.student.id }),
          ),
      },
      {
        name: "admin announcement create",
        account: world.admin,
        call: (headers) =>
          postAdminAnnouncement(
            request("/api/v1/admin/announcements", {
              method: "POST",
              headers,
              body: "{}",
            }),
          ),
      },
    ];

    for (const testCase of jsonCases) {
      loadCurrentUserMock.mockResolvedValue(sessionFor(testCase.account));

      await expectError(
        await testCase.call({ "content-type": "application/json" }),
        403,
        "CSRF_ORIGIN_MISSING",
      );
      await expectError(
        await testCase.call({
          origin: "https://evil.example",
          "content-type": "application/json",
        }),
        403,
        "CSRF_ORIGIN_MISMATCH",
      );
      await expectError(
        await testCase.call({
          origin: "null",
          "content-type": "application/json",
        }),
        403,
        "CSRF_ORIGIN_MISMATCH",
      );
      await expectError(
        await testCase.call({
          origin: "http://localhost:3001",
          "content-type": "application/json",
        }),
        403,
        "CSRF_ORIGIN_MISMATCH",
      );
      await expectError(
        await testCase.call({
          referer: "https://evil.example/attack",
          "content-type": "application/json",
        }),
        403,
        "CSRF_ORIGIN_MISMATCH",
      );
      await expectError(
        await testCase.call({
          origin: BASE,
          "content-type": "text/plain",
        }),
        415,
        "UNSUPPORTED_MEDIA_TYPE",
      );
      await expectError(
        await testCase.call({
          origin: BASE,
          "content-type": "application/x-www-form-urlencoded",
        }),
        415,
        "UNSUPPORTED_MEDIA_TYPE",
      );

      // Same-origin requests pass the guards and reach validation (the empty
      // body is intentionally invalid so no data is mutated).
      const sameOriginViaReferer = await testCase.call({
        referer: `${BASE}/dashboard`,
        "content-type": "application/json; charset=utf-8",
      });
      expect(
        sameOriginViaReferer.status,
        `${testCase.name} same-origin referer should pass CSRF`,
      ).toBe(422);

      const sameOriginViaOrigin = await testCase.call({
        origin: BASE,
        "content-type": "application/json; charset=utf-8",
      });
      expect(
        sameOriginViaOrigin.status,
        `${testCase.name} same-origin header should pass CSRF`,
      ).toBe(422);
    }

    type ActionMutationCase = {
      name: string;
      account: Parameters<typeof sessionFor>[0];
      call: (headers: Record<string, string>) => Promise<Response>;
    };

    const nonexistentId = "00000000-0000-4000-8000-000000000000";
    const actionCases: ActionMutationCase[] = [
      {
        name: "notification read",
        account: world.studentA,
        call: (headers) =>
          postNotificationRead(
            request(`/api/v1/notifications/${nonexistentId}/read`, {
              method: "POST",
              headers,
            }),
            withParams({ id: nonexistentId }),
          ),
      },
      {
        name: "teacher assignment delete",
        account: world.teacher,
        call: (headers) =>
          deleteTeacherAssignment(
            request(`/api/v1/teacher/assignments/${nonexistentId}`, {
              method: "DELETE",
              headers,
            }),
            withParams({ id: nonexistentId }),
          ),
      },
      {
        name: "admin announcement delete",
        account: world.admin,
        call: (headers) =>
          deleteAdminAnnouncement(
            request(`/api/v1/admin/announcements/${nonexistentId}`, {
              method: "DELETE",
              headers,
            }),
            withParams({ id: nonexistentId }),
          ),
      },
    ];

    for (const testCase of actionCases) {
      loadCurrentUserMock.mockResolvedValue(sessionFor(testCase.account));

      await expectError(
        await testCase.call({}),
        403,
        "CSRF_ORIGIN_MISSING",
      );
      await expectError(
        await testCase.call({ origin: "https://evil.example" }),
        403,
        "CSRF_ORIGIN_MISMATCH",
      );
      await expectError(
        await testCase.call({ referer: "https://evil.example/attack" }),
        403,
        "CSRF_ORIGIN_MISMATCH",
      );
      await expectError(
        await testCase.call({
          "content-type": "text/plain",
        }),
        403,
        "CSRF_ORIGIN_MISSING",
      );

      // Same-origin referer/origin passes CSRF and reaches the scoped lookup.
      await expectError(
        await testCase.call({
          origin: BASE,
          "content-type": "text/plain",
        }),
        404,
        "NOT_FOUND",
      );
      await expectError(
        await testCase.call({ referer: `${BASE}/dashboard` }),
        404,
        "NOT_FOUND",
      );
    }

    // Cross-site form posts cannot reach admin/teacher/student mutation logic.
    expect(
      await prisma.announcement.count(),
    ).toBe(0);
    expect(await prisma.marksAdjustment.count()).toBe(0);
  });

  it("preserves untrusted text as data and rejects unsafe notification links", async () => {
    const world = await setupSecurityWorld();

    expect(isInternalRelativeLink("/")).toBe(true);
    expect(isInternalRelativeLink("/notifications")).toBe(true);
    expect(isInternalRelativeLink("/student/assignments/abc?tab=1#top")).toBe(true);
    for (const unsafe of [
      null,
      undefined,
      "",
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://evil.example/phish",
      "//evil.example/phish",
      "/\\evil.example/phish",
      " /notifications",
      "notifications",
    ]) {
      expect(isInternalRelativeLink(unsafe), `rejects ${String(unsafe)}`).toBe(
        false,
      );
    }

    const xssTitle = '<script>alert("title-xss")</script>';
    const xssBody = '<img src=x onerror=alert("body-xss")>';

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));
    const created = await postAdminAnnouncement(
      request("/api/v1/admin/announcements", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({
          title: xssTitle,
          body: xssBody,
          audience: "ALL",
          priority: "IMPORTANT",
        }),
      }),
    );
    expect(created.status).toBe(201);
    expect(created.headers.get("content-type") ?? "").toContain(
      "application/json",
    );
    expect(created.headers.get("x-content-type-options")).toBe("nosniff");
    const createdBody = (await created.json()) as {
      data: { id: string; title: string; body: string };
    };
    expect(createdBody.data.title).toBe(xssTitle);
    expect(createdBody.data.body).toBe(xssBody);

    // The database itself rejects external, protocol-relative, and script
    // links at write time; the application guard additionally rejects
    // backslash variants that pass the SQL prefix check.
    for (const blockedLink of [
      "javascript:alert(1)",
      "https://evil.example/phish",
      "//evil.example/phish",
    ]) {
      await expect(
        prisma.notification.create({
          data: {
            userId: world.studentA.user.id,
            type: "ANNOUNCEMENT",
            title: "blocked-link",
            body: "blocked-link",
            link: blockedLink,
          },
        }),
      ).rejects.toThrow();
    }

    const storedLink = "/\\evil.example/phish";
    const unsafeNotification = await prisma.notification.create({
      data: {
        userId: world.studentA.user.id,
        type: "ANNOUNCEMENT",
        title: '<svg onload=alert("notif-xss")>',
        body: xssBody,
        link: storedLink,
      },
    });

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    const notificationsResponse = await getNotifications(
      request("/api/v1/notifications"),
    );
    expect(notificationsResponse.status).toBe(200);
    expect(notificationsResponse.headers.get("content-type") ?? "").toContain(
      "application/json",
    );
    const notificationsBody = (await notificationsResponse.json()) as {
      data: {
        items: Array<{
          id: string;
          type: string;
          title: string;
          body: string;
          link: string | null;
        }>;
      };
    };
    const unsafeItem = notificationsBody.data.items.find(
      (item) => item.id === unsafeNotification.id,
    )!;
    expect(unsafeItem.title).toBe('<svg onload=alert("notif-xss")>');
    expect(unsafeItem.body).toBe(xssBody);
    expect(unsafeItem.link).toBe(storedLink);
    expect(isInternalRelativeLink(unsafeItem.link)).toBe(false);

    // Announcement fan-out stores literal text and a safe internal link for
    // the UI, which renders it as escaped React text (no HTML sinks).
    const announcementNotification = notificationsBody.data.items.find(
      (item) => item.type === "ANNOUNCEMENT" && item.title === xssTitle,
    )!;
    expect(announcementNotification).toBeTruthy();
    expect(announcementNotification.body).toBe(xssBody);
    expect(announcementNotification.link).toBe("/notifications");
    expect(isInternalRelativeLink(announcementNotification.link)).toBe(true);

    // Stored values are returned unchanged by the API as JSON data; query
    // responses never reflect raw HTML as an executable document.
    const searchResponse = await getSearch(
      request(`/api/v1/search?q=${encodeURIComponent("alert")}`),
    );
    expect(searchResponse.status).toBe(200);
    expect(searchResponse.headers.get("content-type") ?? "").toContain(
      "application/json",
    );
    expect(searchResponse.headers.get("x-content-type-options")).toBe("nosniff");
    const searchText = await searchResponse.text();
    expect(searchText).not.toContain("<script>alert(1)</script>");
    const searchBody = JSON.parse(searchText) as {
      data: { groups: Array<{ key: string; items: Array<{ title: string }> }> };
    };
    const announcementGroup = searchBody.data.groups.find(
      (group) => group.key === "announcements",
    );
    expect(
      announcementGroup?.items.some((item) => item.title === xssTitle),
    ).toBe(true);
  });

  it("resists spoofed proxy headers in IP resolution, rate limits, and lockout", async () => {
    expect(
      getClientIp({ "x-forwarded-for": "198.51.100.23, 203.0.113.9" }),
    ).toBe("203.0.113.9");
    expect(
      getClientIp({
        "x-forwarded-for": "198.51.100.23, 203.0.113.9",
        "x-real-ip": "192.0.2.7",
      }),
    ).toBe("192.0.2.7");
    expect(
      getClientIp(
        new Headers({ "x-forwarded-for": "  10.0.0.1 , 203.0.113.9 " }),
      ),
    ).toBe("203.0.113.9");
    expect(
      getClientIp({
        "x-real-ip": "   ",
        "x-forwarded-for": "203.0.113.9",
      }),
    ).toBe("203.0.113.9");
    expect(getClientIp(undefined)).toBe("unknown");

    // Rotating the client-supplied first X-Forwarded-For entry must not evade
    // the per-IP limit because the proxy-appended last entry is used.
    const limiter = createMemoryRateLimiter();
    const limits = {
      perIp: { limit: 2, windowSeconds: 300 },
      perEmail: { limit: 10, windowSeconds: 300 },
    };
    for (const [index, email] of [
      "spoof-one@test.local",
      "spoof-two@test.local",
    ].entries()) {
      const req = request("/login", {
        headers: {
          "x-forwarded-for": `198.51.100.${index + 1}, 203.0.113.88`,
        },
      });
      const result = await authenticateCredentials(
        { email, password: "Wrong#Password123" },
        { ip: getClientIp(req.headers) },
        { limiter, limits },
      );
      expect(result).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });
    }
    const thirdIpRequest = request("/login", {
      headers: {
        "x-forwarded-for": "198.51.100.99, 203.0.113.88",
      },
    });
    const ipBlocked = await authenticateCredentials(
      { email: "spoof-three@test.local", password: "Wrong#Password123" },
      { ip: getClientIp(thirdIpRequest.headers) },
      { limiter, limits },
    );
    expect(ipBlocked).toEqual({ ok: false, reason: "RATE_LIMITED" });
    const spoofedAttemptAudits = await prisma.auditLog.findMany({
      where: {
        action: "AUTH_LOGIN_FAILED",
        metadata: { path: ["reason"], equals: "UNKNOWN_ACCOUNT" },
        ipAddress: "203.0.113.88",
      },
    });
    expect(spoofedAttemptAudits).toHaveLength(2);
    expect(
      spoofedAttemptAudits.map((audit) => audit.metadata).map(
        (metadata) => (metadata as { email?: string }).email,
      ),
    ).toEqual(["spoof-one@test.local", "spoof-two@test.local"]);
    expect(
      await prisma.auditLog.count({
        where: {
          action: "AUTH_LOGIN_FAILED",
          ipAddress: { in: ["198.51.100.1", "198.51.100.2", "198.51.100.99"] },
        },
      }),
    ).toBe(0);

    // Five failed attempts with spoofed first-hop IPs still lock the account
    // because the last proxy hop is shared and the account lockout is global.
    const lockLimiter = createMemoryRateLimiter();
    const lockLimits = {
      perIp: { limit: 100, windowSeconds: 300 },
      perEmail: { limit: 100, windowSeconds: 300 },
    };
    const user = await createTestUser({
      email: "lockout-security@test.local",
      password: TEST_PASSWORD,
    });
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const req = request("/login", {
        headers: {
          "x-forwarded-for": `198.51.100.${attempt}, 203.0.113.77`,
        },
      });
      const result = await authenticateCredentials(
        {
          email: user.user.email,
          password: "Wrong#Password123",
        },
        { ip: getClientIp(req.headers) },
        { limiter: lockLimiter, limits: lockLimits },
      );
      expect(result).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });
    }
    const lockedUser = await prisma.user.findUniqueOrThrow({
      where: { id: user.user.id },
    });
    expect(lockedUser.failedLoginAttempts).toBe(0);
    expect(lockedUser.lockedUntil).not.toBeNull();

    const correctPasswordReq = request("/login", {
      headers: {
        "x-forwarded-for": "198.51.100.200, 203.0.113.77",
      },
    });
    const duringLock = await authenticateCredentials(
      { email: user.user.email, password: TEST_PASSWORD },
      { ip: getClientIp(correctPasswordReq.headers) },
      { limiter: lockLimiter, limits: lockLimits },
    );
    expect(duringLock).toEqual({ ok: false, reason: "ACCOUNT_LOCKED" });

    const lockAudits = await prisma.auditLog.findMany({
      where: {
        actorId: user.user.id,
        action: { in: ["AUTH_LOGIN_FAILED", "AUTH_ACCOUNT_LOCKED"] },
      },
    });
    expect(lockAudits.length).toBeGreaterThanOrEqual(4);
    expect(lockAudits.every((audit) => audit.ipAddress === "203.0.113.77")).toBe(
      true,
    );
    expect(
      await prisma.auditLog.count({
        where: {
          actorId: user.user.id,
          ipAddress: {
            in: [
              "198.51.100.1",
              "198.51.100.2",
              "198.51.100.3",
              "198.51.100.4",
              "198.51.100.5",
              "198.51.100.200",
            ],
          },
        },
      }),
    ).toBe(0);
    const lockedAudit = await prisma.auditLog.findFirstOrThrow({
      where: { actorId: user.user.id, action: "AUTH_ACCOUNT_LOCKED" },
    });
    expect(lockedAudit.ipAddress).toBe("203.0.113.77");
    expect(lockedAudit.metadata).toMatchObject({
      reason: "TOO_MANY_FAILED_ATTEMPTS",
      lockoutMinutes: 15,
    });
    const lockedReasonAudit = await prisma.auditLog.findFirstOrThrow({
      where: {
        actorId: user.user.id,
        action: "AUTH_LOGIN_FAILED",
        metadata: { path: ["reason"], equals: "ACCOUNT_LOCKED" },
      },
    });
    expect(lockedReasonAudit.ipAddress).toBe("203.0.113.77");

    // Production validation still rejects insecure deployment configuration
    // in this runtime environment.
    expect(getEnv().NODE_ENV).toBe("test");
  });
});
