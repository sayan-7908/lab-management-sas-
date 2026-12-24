import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/prisma";
import { createNotifications } from "@/server/services/notifications";
import { invalidateLeaderboardCache } from "@/server/services/leaderboards";
import { resetDatabase, createTestUser } from "../helpers/db";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  setupTeachingWorld,
} from "../helpers/teaching";
import { createSubmission } from "../helpers/grading";

const loadCurrentUserMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/session", () => ({
  loadCurrentUser: loadCurrentUserMock,
}));

import { GET as getAdminLeaderboards } from "@/app/api/v1/admin/leaderboards/route";
import { PUT as putAdminLeaderboardWeights } from "@/app/api/v1/admin/leaderboards/weights/route";
import { POST as postAdminLeaderboardRebuild } from "@/app/api/v1/admin/leaderboards/rebuild/route";
import { GET as getAdminReports } from "@/app/api/v1/admin/reports/route";
import { GET as getTeacherLeaderboard } from "@/app/api/v1/teacher/leaderboard/route";
import { GET as getTeacherReports } from "@/app/api/v1/teacher/reports/route";
import { GET as getStudentLeaderboard } from "@/app/api/v1/student/leaderboard/route";
import { GET as getNotifications } from "@/app/api/v1/notifications/route";
import { GET as getUnreadCount } from "@/app/api/v1/notifications/unread-count/route";
import { POST as postNotificationReadAll } from "@/app/api/v1/notifications/read-all/route";
import { POST as postNotificationRead } from "@/app/api/v1/notifications/[id]/read/route";
import { GET as getSearch } from "@/app/api/v1/search/route";

const BASE = "http://localhost:3000";
const HIDDEN_INPUT = "SECRET_API_HIDDEN_INPUT_77";
const HIDDEN_OUTPUT = "SECRET_API_HIDDEN_OUTPUT_77";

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
): Promise<{ error: { code: string; message: string; details?: unknown } }> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as {
    error: { code: string; message: string; details?: unknown };
  };
  expect(body.error.code).toBe(code);
  return body;
}

async function responseData<T>(response: Response): Promise<T> {
  const body = (await response.json()) as { data: T };
  return body.data;
}

function withParams<P extends Record<string, string>>(params: P) {
  return { params: Promise.resolve(params) };
}

function groupItems(
  result: {
    groups: Array<{ key: string; items: Array<{ id: string; href: string }> }>;
  },
  key: string,
) {
  return result.groups.find((group) => group.key === key)?.items ?? [];
}

async function setupApiWorld() {
  const world = await setupTeachingWorld();
  const ece = await prisma.department.create({
    data: { code: "ECE", name: "Quasar Electronics" },
  });
  await prisma.department.update({
    where: { id: world.department.id },
    data: { name: "Quasar Computer Science" },
  });
  await prisma.lab.update({
    where: { id: world.lab.id },
    data: { name: "Quasar Alpha Lab" },
  });
  await prisma.lab.update({
    where: { id: world.secondLab.id },
    data: { name: "Quasar Beta Lab" },
  });
  await prisma.user.update({
    where: { id: world.teacher.user.id },
    data: { name: "Quasar Teacher One" },
  });
  await prisma.user.update({
    where: { id: world.secondTeacher.user.id },
    data: { name: "Quasar Teacher Two" },
  });
  await prisma.user.update({
    where: { id: world.teacherWithoutLab.user.id },
    data: { name: "Quasar Teacher Three" },
  });

  const studentA = await createStudentAccount({
    email: "api-student-a@test.local",
    name: "Quasar Student Alpha",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "API-1001",
    rollNumber: "API-001",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentA.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentB = await createStudentAccount({
    email: "api-student-b@test.local",
    name: "Quasar Student Beta",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "API-1002",
    rollNumber: "API-002",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentB.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentC = await createStudentAccount({
    email: "api-student-c@test.local",
    name: "Quasar Student Gamma",
    departmentId: ece.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "API-1003",
    rollNumber: "API-003",
  });
  await enrollStudentInLab({
    labId: world.secondLab.id,
    studentId: studentC.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentNoProfile = await createTestUser({
    email: "api-no-profile@test.local",
    name: "Quasar No Profile",
    role: "STUDENT",
  });

  const problemA = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Quasar Alpha Problem",
    slug: "quasar-alpha-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    difficulty: "EASY",
    testCases: [
      { input: "visible-api\n", expectedOutput: "out-api\n", isHidden: false },
      { input: HIDDEN_INPUT, expectedOutput: HIDDEN_OUTPUT, isHidden: true },
    ],
  });
  const problemB = await createProblemFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    title: "Quasar Beta Problem",
    slug: "quasar-beta-problem",
    status: "PUBLISHED",
    visibility: "LAB",
    difficulty: "EASY",
  });
  const assignmentA = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Quasar Alpha Assignment",
    status: "PUBLISHED",
    startAt: new Date(Date.now() - 2 * 24 * 60 * 60_000),
    dueAt: new Date(Date.now() + 2 * 24 * 60 * 60_000),
    batchIds: [world.batch.id],
    questions: [{ problemId: problemA.id, points: 20, order: 1 }],
  });
  const assignmentB = await createAssignmentFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    title: "Quasar Beta Assignment",
    status: "PUBLISHED",
    startAt: new Date(Date.now() - 2 * 24 * 60 * 60_000),
    dueAt: new Date(Date.now() + 2 * 24 * 60 * 60_000),
    batchIds: [world.batch.id],
    questions: [{ problemId: problemB.id, points: 20, order: 1 }],
  });

  const acceptedAt = new Date(Date.now() - 10 * 60_000);
  await createSubmission({
    studentId: studentA.student.id,
    problemId: problemA.id,
    assignmentQuestionId: assignmentA.questions[0]!.id,
    labId: world.lab.id,
    status: "ACCEPTED",
    submittedAt: acceptedAt,
  });
  await createSubmission({
    studentId: studentC.student.id,
    problemId: problemB.id,
    assignmentQuestionId: assignmentB.questions[0]!.id,
    labId: world.secondLab.id,
    status: "ACCEPTED",
    submittedAt: new Date(Date.now() - 5 * 60_000),
  });

  const publishedAt = new Date(Date.now() - 60_000);
  const announcementBase = {
    body: "Quasar announcement body",
    createdById: world.admin.user.id,
    publishedAt,
  };
  const announcementAll = await prisma.announcement.create({
    data: { ...announcementBase, title: "Quasar All Notice", audience: "ALL" },
  });
  const announcementTeacher = await prisma.announcement.create({
    data: {
      ...announcementBase,
      title: "Quasar Teacher Notice",
      audience: "ROLE",
      role: "TEACHER",
    },
  });
  const announcementStudent = await prisma.announcement.create({
    data: {
      ...announcementBase,
      title: "Quasar Student Notice",
      audience: "ROLE",
      role: "STUDENT",
    },
  });
  const announcementLabA = await prisma.announcement.create({
    data: {
      ...announcementBase,
      title: "Quasar Lab A Notice",
      audience: "LAB",
      labId: world.lab.id,
    },
  });
  const announcementLabB = await prisma.announcement.create({
    data: {
      ...announcementBase,
      title: "Quasar Lab B Notice",
      audience: "LAB",
      labId: world.secondLab.id,
    },
  });
  const announcementCse = await prisma.announcement.create({
    data: {
      ...announcementBase,
      title: "Quasar CSE Notice",
      audience: "DEPARTMENT",
      departmentId: world.department.id,
    },
  });
  const announcementEce = await prisma.announcement.create({
    data: {
      ...announcementBase,
      title: "Quasar ECE Notice",
      audience: "DEPARTMENT",
      departmentId: ece.id,
    },
  });

  return {
    ...world,
    ece,
    studentA,
    studentB,
    studentC,
    studentNoProfile,
    problemA,
    problemB,
    assignmentA,
    assignmentB,
    announcementAll,
    announcementTeacher,
    announcementStudent,
    announcementLabA,
    announcementLabB,
    announcementCse,
    announcementEce,
  };
}

describe("Phase 6 API integration", () => {
  beforeEach(async () => {
    await resetDatabase();
    await invalidateLeaderboardCache();
    loadCurrentUserMock.mockReset();
  });

  it("enforces authentication, roles, password-change guards, CSRF, and validation", async () => {
    const world = await setupApiWorld();

    loadCurrentUserMock.mockResolvedValue(null);
    await expectError(
      await getAdminLeaderboards(request("/api/v1/admin/leaderboards")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await putAdminLeaderboardWeights(
        request("/api/v1/admin/leaderboards/weights", {
          method: "PUT",
          headers: jsonHeaders(),
          body: "{}",
        }),
      ),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await postAdminLeaderboardRebuild(
        request("/api/v1/admin/leaderboards/rebuild", {
          method: "POST",
          headers: jsonHeaders(),
          body: "{}",
        }),
      ),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getAdminReports(request("/api/v1/admin/reports?type=analytics-summary")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getTeacherLeaderboard(request("/api/v1/teacher/leaderboard")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getTeacherReports(
        request("/api/v1/teacher/reports?type=leaderboard"),
      ),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getStudentLeaderboard(request("/api/v1/student/leaderboard")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getNotifications(request("/api/v1/notifications")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getUnreadCount(request("/api/v1/notifications/unread-count")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await postNotificationReadAll(
        request("/api/v1/notifications/read-all", { method: "POST" }),
      ),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await postNotificationRead(
        request("/api/v1/notifications/not-a-uuid/read", { method: "POST" }),
        withParams({ id: "not-a-uuid" }),
      ),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getSearch(request("/api/v1/search?q=Quasar")),
      401,
      "UNAUTHORIZED",
    );

    // Students cannot reach admin or teacher endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    await expectError(
      await getAdminLeaderboards(request("/api/v1/admin/leaderboards")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getAdminReports(
        request("/api/v1/admin/reports?type=analytics-summary"),
      ),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getTeacherLeaderboard(request("/api/v1/teacher/leaderboard")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getTeacherReports(
        request("/api/v1/teacher/reports?type=leaderboard"),
      ),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await putAdminLeaderboardWeights(
        request("/api/v1/admin/leaderboards/weights", {
          method: "PUT",
          headers: jsonHeaders(),
          body: JSON.stringify({ easyPoints: 20 }),
        }),
      ),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await postAdminLeaderboardRebuild(
        request("/api/v1/admin/leaderboards/rebuild", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({}),
        }),
      ),
      403,
      "FORBIDDEN",
    );

    // Teachers cannot reach admin or student endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    await expectError(
      await getAdminLeaderboards(request("/api/v1/admin/leaderboards")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getStudentLeaderboard(request("/api/v1/student/leaderboard")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await putAdminLeaderboardWeights(
        request("/api/v1/admin/leaderboards/weights", {
          method: "PUT",
          headers: jsonHeaders(),
          body: JSON.stringify({ easyPoints: 20 }),
        }),
      ),
      403,
      "FORBIDDEN",
    );

    // Super admins cannot reach teacher or student endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));
    await expectError(
      await getTeacherLeaderboard(request("/api/v1/teacher/leaderboard")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getTeacherReports(
        request("/api/v1/teacher/reports?type=leaderboard"),
      ),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getStudentLeaderboard(request("/api/v1/student/leaderboard")),
      403,
      "FORBIDDEN",
    );

    // Password-change-required blocks every Phase 6 surface.
    loadCurrentUserMock.mockResolvedValue({
      ...sessionFor(world.teacher),
      mustChangePassword: true,
    });
    await expectError(
      await getTeacherLeaderboard(request("/api/v1/teacher/leaderboard")),
      403,
      "PASSWORD_CHANGE_REQUIRED",
    );
    await expectError(
      await getSearch(request("/api/v1/search?q=Quasar")),
      403,
      "PASSWORD_CHANGE_REQUIRED",
    );
    loadCurrentUserMock.mockResolvedValue({
      ...sessionFor(world.admin),
      mustChangePassword: true,
    });
    await expectError(
      await getAdminLeaderboards(request("/api/v1/admin/leaderboards")),
      403,
      "PASSWORD_CHANGE_REQUIRED",
    );
    loadCurrentUserMock.mockResolvedValue({
      ...sessionFor(world.studentA),
      mustChangePassword: true,
    });
    await expectError(
      await getStudentLeaderboard(request("/api/v1/student/leaderboard")),
      403,
      "PASSWORD_CHANGE_REQUIRED",
    );
    await expectError(
      await getNotifications(request("/api/v1/notifications")),
      403,
      "PASSWORD_CHANGE_REQUIRED",
    );

    // Explicit lab/profile errors.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacherWithoutLab));
    await expectError(
      await getTeacherLeaderboard(request("/api/v1/teacher/leaderboard")),
      403,
      "NO_ACTIVE_LAB",
    );
    await expectError(
      await getTeacherReports(
        request("/api/v1/teacher/reports?type=leaderboard"),
      ),
      403,
      "NO_ACTIVE_LAB",
    );
    await expectError(
      await getSearch(request("/api/v1/search?q=Quasar")),
      403,
      "NO_ACTIVE_LAB",
    );
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentNoProfile));
    await expectError(
      await getStudentLeaderboard(request("/api/v1/student/leaderboard")),
      403,
      "STUDENT_PROFILE_MISSING",
    );
    await expectError(
      await getSearch(request("/api/v1/search?q=Quasar")),
      403,
      "STUDENT_PROFILE_MISSING",
    );

    // CSRF origin and JSON content-type checks on mutations.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));
    const weightsBody = JSON.stringify({ easyPoints: 20 });
    await expectError(
      await putAdminLeaderboardWeights(
        request("/api/v1/admin/leaderboards/weights", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: weightsBody,
        }),
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await putAdminLeaderboardWeights(
        request("/api/v1/admin/leaderboards/weights", {
          method: "PUT",
          headers: jsonHeaders({ origin: "https://evil.example" }),
          body: weightsBody,
        }),
      ),
      403,
      "CSRF_ORIGIN_MISMATCH",
    );
    await expectError(
      await putAdminLeaderboardWeights(
        request("/api/v1/admin/leaderboards/weights", {
          method: "PUT",
          headers: { origin: BASE, "content-type": "text/plain" },
          body: weightsBody,
        }),
      ),
      415,
      "UNSUPPORTED_MEDIA_TYPE",
    );
    await expectError(
      await postAdminLeaderboardRebuild(
        request("/api/v1/admin/leaderboards/rebuild", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await postAdminLeaderboardRebuild(
        request("/api/v1/admin/leaderboards/rebuild", {
          method: "POST",
          headers: { origin: BASE, "content-type": "text/plain" },
          body: JSON.stringify({}),
        }),
      ),
      415,
      "UNSUPPORTED_MEDIA_TYPE",
    );
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    await expectError(
      await postNotificationReadAll(
        request("/api/v1/notifications/read-all", { method: "POST" }),
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await postNotificationReadAll(
        request("/api/v1/notifications/read-all", {
          method: "POST",
          headers: { origin: "https://evil.example" },
        }),
      ),
      403,
      "CSRF_ORIGIN_MISMATCH",
    );
    await expectError(
      await postNotificationRead(
        request("/api/v1/notifications/not-a-uuid/read", { method: "POST" }),
        withParams({ id: "not-a-uuid" }),
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );

    // Schema validation errors across every Phase 6 query/body surface.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));
    await expectError(
      await getAdminLeaderboards(
        request("/api/v1/admin/leaderboards?scope=DEPARTMENT"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getAdminLeaderboards(
        request("/api/v1/admin/leaderboards?scope=LAB&scopeId=not-a-uuid"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getAdminLeaderboards(request("/api/v1/admin/leaderboards?scope=BOGUS")),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getAdminLeaderboards(request("/api/v1/admin/leaderboards?limit=0")),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await putAdminLeaderboardWeights(
        request("/api/v1/admin/leaderboards/weights", {
          method: "PUT",
          headers: jsonHeaders(),
          body: JSON.stringify({}),
        }),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await putAdminLeaderboardWeights(
        request("/api/v1/admin/leaderboards/weights", {
          method: "PUT",
          headers: jsonHeaders(),
          body: JSON.stringify({ easyPoints: -5 }),
        }),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await postAdminLeaderboardRebuild(
        request("/api/v1/admin/leaderboards/rebuild", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({ scope: "LAB" }),
        }),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await postAdminLeaderboardRebuild(
        request("/api/v1/admin/leaderboards/rebuild", {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            scopeId: "11111111-1111-4111-8111-111111111111",
          }),
        }),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getAdminReports(
        request("/api/v1/admin/reports?type=leaderboard&scope=LAB"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getAdminReports(
        request(
          "/api/v1/admin/reports?type=analytics-summary&scopeId=not-a-uuid",
        ),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getAdminReports(request("/api/v1/admin/reports?type=unknown")),
      422,
      "VALIDATION_ERROR",
    );

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    await expectError(
      await getTeacherLeaderboard(
        request("/api/v1/teacher/leaderboard?scope=DEPARTMENT"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getTeacherLeaderboard(
        request("/api/v1/teacher/leaderboard?period=YEARLY"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getTeacherReports(
        request("/api/v1/teacher/reports?type=assignment-results"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getTeacherReports(
        request(
          "/api/v1/teacher/reports?type=assignment-results&assignmentId=not-a-uuid",
        ),
      ),
      422,
      "VALIDATION_ERROR",
    );

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    await expectError(
      await getStudentLeaderboard(
        request("/api/v1/student/leaderboard?scope=LAB"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getNotifications(
        request("/api/v1/notifications?pageSize=500"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getNotifications(
        request("/api/v1/notifications?unreadOnly=maybe"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getSearch(request("/api/v1/search?q=a")),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getSearch(request("/api/v1/search")),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getSearch(request("/api/v1/search?q=Quasar&limit=50")),
      422,
      "VALIDATION_ERROR",
    );
  });

  it("serves admin leaderboards, weights, rebuilds, and CSV/PDF reports with audit logs", async () => {
    const world = await setupApiWorld();
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));

    const college = await getAdminLeaderboards(
      request("/api/v1/admin/leaderboards?scope=COLLEGE&period=ALL_TIME&limit=50"),
    );
    expect(college.status).toBe(200);
    expect(college.headers.get("cache-control")).toContain("no-store");
    expect(college.headers.get("x-content-type-options")).toBe("nosniff");
    const collegeData = await responseData<{
      scope: string;
      scopeName: string;
      periodKey: string;
      totalStudents: number;
      entries: Array<{ student: { id: string; studentId: string }; rank: number }>;
    }>(college);
    expect(collegeData).toMatchObject({
      scope: "COLLEGE",
      scopeName: "College-wide",
      periodKey: "ALL",
      totalStudents: 3,
    });
    expect(collegeData.entries.map((entry) => entry.student.studentId).sort()).toEqual([
      "API-1001",
      "API-1002",
      "API-1003",
    ]);

    const department = await getAdminLeaderboards(
      request(
        `/api/v1/admin/leaderboards?scope=DEPARTMENT&scopeId=${world.department.id}&period=WEEKLY`,
      ),
    );
    expect(department.status).toBe(200);
    const departmentData = await responseData<{
      scopeId: string;
      totalStudents: number;
      entries: Array<{ student: { studentId: string } }>;
    }>(department);
    expect(departmentData.scopeId).toBe(world.department.id);
    expect(departmentData.totalStudents).toBe(2);
    expect(departmentData.entries.map((entry) => entry.student.studentId)).toEqual([
      "API-1001",
      "API-1002",
    ]);

    const lab = await getAdminLeaderboards(
      request(
        `/api/v1/admin/leaderboards?scope=LAB&scopeId=${world.lab.id}&period=MONTHLY`,
      ),
    );
    expect(lab.status).toBe(200);
    const labData = await responseData<{
      scopeCode: string;
      entries: Array<{ student: { studentId: string } }>;
    }>(lab);
    expect(labData.scopeCode).toBe("LAB-A");
    expect(labData.entries.map((entry) => entry.student.studentId)).toEqual([
      "API-1001",
      "API-1002",
    ]);

    await expectError(
      await getAdminLeaderboards(
        request(
          "/api/v1/admin/leaderboards?scope=LAB&scopeId=11111111-1111-4111-8111-111111111111",
        ),
      ),
      404,
      "NOT_FOUND",
    );

    const updatedWeights = await putAdminLeaderboardWeights(
      request("/api/v1/admin/leaderboards/weights", {
        method: "PUT",
        headers: jsonHeaders(),
        body: JSON.stringify({ easyPoints: 15, activeDayPoints: 2 }),
      }),
    );
    expect(updatedWeights.status).toBe(200);
    const weightsData = await responseData<{
      previous: { easyPoints: number; activeDayPoints: number };
      weights: { easyPoints: number; activeDayPoints: number };
    }>(updatedWeights);
    expect(weightsData.previous.easyPoints).toBe(10);
    expect(weightsData.weights).toMatchObject({
      easyPoints: 15,
      activeDayPoints: 2,
    });
    const weightSetting = await prisma.systemSetting.findUniqueOrThrow({
      where: { key: "leaderboard.weights" },
    });
    expect(weightSetting.value).toMatchObject({ easyPoints: 15, activeDayPoints: 2 });
    expect(weightSetting.updatedById).toBe(world.admin.user.id);
    const weightAudits = await prisma.auditLog.findMany({
      where: { action: "LEADERBOARD_WEIGHTS_UPDATED" },
    });
    expect(weightAudits).toHaveLength(1);
    expect(weightAudits[0]).toMatchObject({
      actorId: world.admin.user.id,
      entityType: "SystemSetting",
      entityId: "leaderboard.weights",
    });

    const rebuild = await postAdminLeaderboardRebuild(
      request("/api/v1/admin/leaderboards/rebuild", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ scope: "COLLEGE", period: "ALL_TIME" }),
      }),
    );
    expect(rebuild.status).toBe(200);
    const rebuildData = await responseData<{
      scopes: number;
      periods: string[];
      snapshots: number;
    }>(rebuild);
    expect(rebuildData).toEqual({
      scopes: 1,
      periods: ["ALL_TIME"],
      snapshots: 3,
      computedAt: expect.any(String),
      periodKeys: { ALL_TIME: "ALL" },
    });
    const rebuildAudits = await prisma.auditLog.findMany({
      where: { action: "LEADERBOARDS_REBUILT" },
    });
    expect(rebuildAudits).toHaveLength(1);
    expect(rebuildAudits[0]).toMatchObject({
      actorId: world.admin.user.id,
      entityType: "Leaderboard",
    });
    expect(rebuildAudits[0]?.metadata).toMatchObject({
      scope: "COLLEGE",
      period: "ALL_TIME",
    });

    // CSV leaderboard report headers, BOM, content, and hidden-test protection.
    const csvResponse = await getAdminReports(
      request(
        "/api/v1/admin/reports?type=leaderboard&format=csv&scope=COLLEGE&period=ALL_TIME",
      ),
    );
    expect(csvResponse.status).toBe(200);
    expect(csvResponse.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(csvResponse.headers.get("content-disposition")).toMatch(
      /^attachment; filename="leaderboard-college-all_time-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(csvResponse.headers.get("x-content-type-options")).toBe("nosniff");
    expect(csvResponse.headers.get("cache-control")).toBe(
      "private, no-store, max-age=0",
    );
    const csvBytes = new Uint8Array(await csvResponse.arrayBuffer());
    expect(Array.from(csvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const csvText = new TextDecoder("utf-8").decode(csvBytes);
    expect(csvText).toContain(
      "Rank,Student ID,Roll Number,Student Name,Department Code,Department,Points",
    );
    expect(csvText).toContain("API-1001");
    expect(csvText).toContain("API-1003");
    expect(csvText).not.toContain(HIDDEN_INPUT);
    expect(csvText).not.toContain(HIDDEN_OUTPUT);

    // Additional report types and PDF headers/magic bytes.
    const departmentCsv = await getAdminReports(
      request(
        "/api/v1/admin/reports?type=department-performance&format=csv&scope=COLLEGE",
      ),
    );
    expect(departmentCsv.status).toBe(200);
    const departmentCsvText = await departmentCsv.text();
    expect(departmentCsvText).toContain("Department Code,Department,Students");
    expect(departmentCsvText).toContain("CSE");

    const labPerformanceCsv = await getAdminReports(
      request(
        "/api/v1/admin/reports?type=lab-performance&format=csv&scope=COLLEGE",
      ),
    );
    expect(labPerformanceCsv.status).toBe(200);
    const labPerformanceText = await labPerformanceCsv.text();
    expect(labPerformanceText).toContain("Lab Code,Lab,Status");
    expect(labPerformanceText).toContain("LAB-A");
    expect(labPerformanceText).toContain("LAB-B");

    const summaryCsv = await getAdminReports(
      request(
        "/api/v1/admin/reports?type=analytics-summary&format=csv&scope=COLLEGE",
      ),
    );
    expect(summaryCsv.status).toBe(200);
    const summaryCsvText = await summaryCsv.text();
    expect(summaryCsvText).toContain("Category,Metric,Value");
    expect(summaryCsvText).toContain("Students total");

    const leaderboardPdf = await getAdminReports(
      request(
        "/api/v1/admin/reports?type=leaderboard&format=pdf&scope=LAB&period=ALL_TIME",
      ),
    );
    // Lab scope without scopeId is validated before the handler.
    expect(leaderboardPdf.status).toBe(422);
    const validLeaderboardPdf = await getAdminReports(
      request(
        `/api/v1/admin/reports?type=leaderboard&format=pdf&scope=LAB&scopeId=${world.lab.id}&period=ALL_TIME`,
      ),
    );
    expect(validLeaderboardPdf.status).toBe(200);
    expect(validLeaderboardPdf.headers.get("content-type")).toBe("application/pdf");
    expect(validLeaderboardPdf.headers.get("content-disposition")).toMatch(
      /^attachment; filename="leaderboard-lab-[a-z0-9-]+-all_time-\d{4}-\d{2}-\d{2}\.pdf"$/,
    );
    expect(validLeaderboardPdf.headers.get("x-content-type-options")).toBe(
      "nosniff",
    );
    expect(validLeaderboardPdf.headers.get("cache-control")).toBe(
      "private, no-store, max-age=0",
    );
    const leaderboardPdfBytes = new Uint8Array(
      await validLeaderboardPdf.arrayBuffer(),
    );
    expect(
      new TextDecoder("latin1").decode(leaderboardPdfBytes.slice(0, 5)),
    ).toBe("%PDF-");

    const summaryPdf = await getAdminReports(
      request(
        "/api/v1/admin/reports?type=analytics-summary&format=pdf&scope=COLLEGE",
      ),
    );
    expect(summaryPdf.status).toBe(200);
    expect(summaryPdf.headers.get("content-type")).toBe("application/pdf");
    expect(summaryPdf.headers.get("content-disposition")).toMatch(
      /^attachment; filename="analytics-summary-\d{4}-\d{2}-\d{2}\.pdf"$/,
    );
    const summaryPdfBytes = new Uint8Array(await summaryPdf.arrayBuffer());
    expect(new TextDecoder("latin1").decode(summaryPdfBytes.slice(0, 5))).toBe(
      "%PDF-",
    );

    const reportAudits = await prisma.auditLog.findMany({
      where: { action: "ADMIN_REPORT_EXPORTED" },
      orderBy: { createdAt: "asc" },
    });
    expect(reportAudits).toHaveLength(6);
    expect(reportAudits.every((row) => row.actorId === world.admin.user.id)).toBe(
      true,
    );
    expect(reportAudits.map((row) => row.metadata)).toEqual([
      expect.objectContaining({ type: "leaderboard", format: "csv", rowCount: 3 }),
      expect.objectContaining({
        type: "department-performance",
        format: "csv",
        rowCount: 2,
      }),
      expect.objectContaining({
        type: "lab-performance",
        format: "csv",
        rowCount: 2,
      }),
      expect.objectContaining({
        type: "analytics-summary",
        format: "csv",
        rowCount: 18,
      }),
      expect.objectContaining({
        type: "leaderboard",
        format: "pdf",
        scopeId: world.lab.id,
        rowCount: 2,
      }),
      expect.objectContaining({
        type: "analytics-summary",
        format: "pdf",
        rowCount: 18,
      }),
    ]);

    await expectError(
      await getAdminReports(
        request(
          "/api/v1/admin/reports?type=leaderboard&format=csv&scope=LAB&scopeId=11111111-1111-4111-8111-111111111111",
        ),
      ),
      404,
      "NOT_FOUND",
    );
    expect(
      await prisma.auditLog.count({ where: { action: "ADMIN_REPORT_EXPORTED" } }),
    ).toBe(6);
  });

  it("enforces teacher and student leaderboard and report scope boundaries", async () => {
    const world = await setupApiWorld();

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    const defaultLab = await getTeacherLeaderboard(
      request("/api/v1/teacher/leaderboard"),
    );
    expect(defaultLab.status).toBe(200);
    const defaultLabData = await responseData<{
      lab: { id: string; code: string };
      scope: string;
      totalStudents: number;
      entries: Array<{ student: { studentId: string } }>;
    }>(defaultLab);
    expect(defaultLabData.lab).toMatchObject({ id: world.lab.id, code: "LAB-A" });
    expect(defaultLabData.scope).toBe("LAB");
    expect(defaultLabData.totalStudents).toBe(2);
    expect(defaultLabData.entries.map((entry) => entry.student.studentId).sort()).toEqual([
      "API-1001",
      "API-1002",
    ]);

    const teacherCollege = await getTeacherLeaderboard(
      request("/api/v1/teacher/leaderboard?scope=COLLEGE&period=ALL_TIME"),
    );
    expect(teacherCollege.status).toBe(200);
    const teacherCollegeData = await responseData<{
      scope: string;
      totalStudents: number;
    }>(teacherCollege);
    expect(teacherCollegeData).toMatchObject({
      scope: "COLLEGE",
      totalStudents: 3,
    });

    await expectError(
      await getTeacherLeaderboard(
        request(
          `/api/v1/teacher/leaderboard?scope=LAB&scopeId=${world.secondLab.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );

    const teacherCsv = await getTeacherReports(
      request(
        "/api/v1/teacher/reports?type=leaderboard&format=csv&period=ALL_TIME",
      ),
    );
    expect(teacherCsv.status).toBe(200);
    expect(teacherCsv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(teacherCsv.headers.get("content-disposition")).toMatch(
      /^attachment; filename="leaderboard-lab-lab-a-all_time-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    const teacherCsvBytes = new Uint8Array(await teacherCsv.arrayBuffer());
    expect(Array.from(teacherCsvBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const teacherCsvText = new TextDecoder("utf-8").decode(teacherCsvBytes);
    expect(teacherCsvText).toContain("API-1001");
    expect(teacherCsvText).toContain("API-1002");
    expect(teacherCsvText).not.toContain("API-1003");
    expect(teacherCsvText).not.toContain(HIDDEN_INPUT);

    const teacherLabPdf = await getTeacherReports(
      request("/api/v1/teacher/reports?type=lab-performance&format=pdf"),
    );
    expect(teacherLabPdf.status).toBe(200);
    expect(teacherLabPdf.headers.get("content-type")).toBe("application/pdf");
    expect(teacherLabPdf.headers.get("content-disposition")).toMatch(
      /^attachment; filename="lab-performance-lab-a-\d{4}-\d{2}-\d{2}\.pdf"$/,
    );
    expect(teacherLabPdf.headers.get("cache-control")).toBe(
      "private, no-store, max-age=0",
    );
    const teacherPdfBytes = new Uint8Array(await teacherLabPdf.arrayBuffer());
    expect(new TextDecoder("latin1").decode(teacherPdfBytes.slice(0, 5))).toBe(
      "%PDF-",
    );

    const teacherResultsCsv = await getTeacherReports(
      request(
        `/api/v1/teacher/reports?type=assignment-results&format=csv&assignmentId=${world.assignmentA.id}`,
      ),
    );
    expect(teacherResultsCsv.status).toBe(200);
    const teacherResultsText = await teacherResultsCsv.text();
    expect(teacherResultsText).toContain("Student ID,Roll Number,Student Name");
    expect(teacherResultsText).toContain("API-1001");
    expect(teacherResultsText).not.toContain("API-1003");
    expect(teacherResultsText).not.toContain(HIDDEN_INPUT);

    const leaderboardAudits = await prisma.auditLog.findMany({
      where: { action: "TEACHER_REPORT_EXPORTED" },
    });
    expect(leaderboardAudits).toHaveLength(1);
    expect(leaderboardAudits[0]).toMatchObject({
      actorId: world.teacher.user.id,
      entityId: world.lab.id,
    });
    expect(
      await prisma.auditLog.count({
        where: {
          action: "LAB_PERFORMANCE_EXPORTED",
          entityId: world.lab.id,
        },
      }),
    ).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: {
          action: "ASSIGNMENT_RESULTS_EXPORTED",
          entityId: world.assignmentA.id,
        },
      }),
    ).toBe(1);

    await expectError(
      await getTeacherReports(
        request(
          `/api/v1/teacher/reports?type=assignment-results&format=csv&assignmentId=${world.assignmentB.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );
    expect(
      await prisma.auditLog.count({
        where: { action: "ASSIGNMENT_RESULTS_EXPORTED" },
      }),
    ).toBe(1);

    // Second teacher sees only lab B.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.secondTeacher));
    const secondTeacherLab = await getTeacherLeaderboard(
      request("/api/v1/teacher/leaderboard"),
    );
    expect(secondTeacherLab.status).toBe(200);
    const secondTeacherData = await responseData<{
      lab: { id: string };
      entries: Array<{ student: { studentId: string } }>;
    }>(secondTeacherLab);
    expect(secondTeacherData.lab.id).toBe(world.secondLab.id);
    expect(secondTeacherData.entries.map((entry) => entry.student.studentId)).toEqual([
      "API-1003",
    ]);
    await expectError(
      await getTeacherReports(
        request(
          `/api/v1/teacher/reports?type=assignment-results&assignmentId=${world.assignmentA.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );

    // Student views are scoped and expose ownEntry even outside the page limit.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    const studentCollege = await getStudentLeaderboard(
      request("/api/v1/student/leaderboard?scope=COLLEGE&period=ALL_TIME"),
    );
    expect(studentCollege.status).toBe(200);
    const studentCollegeData = await responseData<{
      ownStudentId: string;
      ownEntry: { isCurrentStudent: boolean; student: { id: string } } | null;
      entries: Array<{ isCurrentStudent: boolean; student: { id: string } }>;
    }>(studentCollege);
    expect(studentCollegeData.ownStudentId).toBe(world.studentA.student.id);
    expect(studentCollegeData.ownEntry).toMatchObject({
      isCurrentStudent: true,
      student: { id: world.studentA.student.id },
    });
    expect(
      studentCollegeData.entries.some(
        (entry) =>
          entry.student.id === world.studentA.student.id &&
          entry.isCurrentStudent,
      ),
    ).toBe(true);
    expect(studentCollegeData.entries).toHaveLength(3);

    const studentDept = await getStudentLeaderboard(
      request("/api/v1/student/leaderboard?scope=DEPARTMENT&period=ALL_TIME"),
    );
    expect(studentDept.status).toBe(200);
    const studentDeptData = await responseData<{
      scopeId: string;
      entries: Array<{ student: { studentId: string } }>;
    }>(studentDept);
    expect(studentDeptData.scopeId).toBe(world.department.id);
    expect(studentDeptData.entries.map((entry) => entry.student.studentId)).toEqual([
      "API-1001",
      "API-1002",
    ]);

    const studentLab = await getStudentLeaderboard(
      request(
        `/api/v1/student/leaderboard?scope=LAB&scopeId=${world.lab.id}&period=WEEKLY`,
      ),
    );
    expect(studentLab.status).toBe(200);
    await expectError(
      await getStudentLeaderboard(
        request(
          `/api/v1/student/leaderboard?scope=DEPARTMENT&scopeId=${world.ece.id}`,
        ),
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

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentB));
    const limited = await getStudentLeaderboard(
      request("/api/v1/student/leaderboard?scope=COLLEGE&limit=1"),
    );
    expect(limited.status).toBe(200);
    const limitedData = await responseData<{
      limit: number;
      ownEntry: {
        rank: number;
        isCurrentStudent: boolean;
        student: { id: string };
      } | null;
      entries: Array<{ isCurrentStudent: boolean; student: { id: string } }>;
    }>(limited);
    expect(limitedData.limit).toBe(1);
    expect(limitedData.entries).toHaveLength(1);
    expect(limitedData.entries[0]?.isCurrentStudent).toBe(false);
    expect(limitedData.ownEntry).toMatchObject({
      rank: 3,
      isCurrentStudent: true,
      student: { id: world.studentB.student.id },
    });

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentNoProfile));
    await expectError(
      await getStudentLeaderboard(request("/api/v1/student/leaderboard")),
      403,
      "STUDENT_PROFILE_MISSING",
    );
  });

  it("serves user notifications with unread counts, ownership checks, and read actions", async () => {
    const world = await setupApiWorld();
    const inserted = await createNotifications([
      {
        userId: world.studentA.user.id,
        type: "SYSTEM",
        title: "API notice one",
        body: "First notification body",
        link: "/notifications",
        dedupeKey: "api-notice-one",
      },
      {
        userId: world.studentA.user.id,
        type: "GRADE",
        title: "API grade ready",
        body: "Grade notification body",
        link: "/student/grades",
        dedupeKey: "api-grade-ready",
      },
      {
        userId: world.studentB.user.id,
        type: "SYSTEM",
        title: "API other student",
        body: "Belongs to student B",
        dedupeKey: "api-other-student",
      },
      {
        userId: world.teacher.user.id,
        type: "ANNOUNCEMENT",
        title: "API teacher notice",
        body: "Belongs to teacher",
        dedupeKey: "api-teacher-notice",
      },
    ]);
    expect(inserted).toBe(4);

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    const firstList = await getNotifications(
      request("/api/v1/notifications?page=1&pageSize=1"),
    );
    expect(firstList.status).toBe(200);
    expect(firstList.headers.get("cache-control")).toContain("no-store");
    const firstListData = await responseData<{
      items: Array<{ id: string; title: string; read: boolean; type: string }>;
      meta: { page: number; pageSize: number; total: number; totalPages: number };
      unreadCount: number;
    }>(firstList);
    expect(firstListData.meta).toEqual({
      page: 1,
      pageSize: 1,
      total: 2,
      totalPages: 2,
    });
    expect(firstListData.items).toHaveLength(1);
    expect(firstListData.unreadCount).toBe(2);

    const unreadList = await getNotifications(
      request("/api/v1/notifications?unreadOnly=true"),
    );
    expect(unreadList.status).toBe(200);
    const unreadListData = await responseData<{
      items: Array<{ id: string; title: string }>;
      unreadCount: number;
    }>(unreadList);
    expect(unreadListData.items).toHaveLength(2);
    expect(unreadListData.unreadCount).toBe(2);
    expect(unreadListData.items.map((item) => item.title).sort()).toEqual([
      "API grade ready",
      "API notice one",
    ]);
    const target = unreadListData.items.find(
      (item) => item.title === "API notice one",
    )!;
    const allList = await getNotifications(
      request("/api/v1/notifications?page=1&pageSize=20"),
    );
    expect(allList.status).toBe(200);
    const allListData = await responseData<{
      items: Array<{ id: string; title: string }>;
    }>(allList);
    expect(allListData.items.some((item) => item.title === "API other student")).toBe(
      false,
    );

    const unreadCountResponse = await getUnreadCount(
      request("/api/v1/notifications/unread-count"),
    );
    expect(unreadCountResponse.status).toBe(200);
    expect(await responseData<{ unreadCount: number }>(unreadCountResponse)).toEqual({
      unreadCount: 2,
    });

    const readResponse = await postNotificationRead(
      request(`/api/v1/notifications/${target.id}/read`, {
        method: "POST",
        headers: { origin: BASE },
      }),
      withParams({ id: target.id }),
    );
    expect(readResponse.status).toBe(200);
    const readData = await responseData<{
      id: string;
      read: boolean;
      readAt: string | null;
    }>(readResponse);
    expect(readData).toMatchObject({
      id: target.id,
      read: true,
    });
    expect(readData.readAt).toBeTruthy();

    const reread = await postNotificationRead(
      request(`/api/v1/notifications/${target.id}/read`, {
        method: "POST",
        headers: { origin: BASE },
      }),
      withParams({ id: target.id }),
    );
    expect(reread.status).toBe(200);
    const rereadData = await responseData<{ readAt: string | null }>(reread);
    expect(rereadData.readAt).toBe(readData.readAt);

    const otherNotification = await prisma.notification.findFirstOrThrow({
      where: { userId: world.studentB.user.id },
    });
    await expectError(
      await postNotificationRead(
        request(`/api/v1/notifications/${otherNotification.id}/read`, {
          method: "POST",
          headers: { origin: BASE },
        }),
        withParams({ id: otherNotification.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await postNotificationRead(
        request(
          "/api/v1/notifications/11111111-1111-4111-8111-111111111111/read",
          {
            method: "POST",
            headers: { origin: BASE },
          },
        ),
        withParams({ id: "11111111-1111-4111-8111-111111111111" }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await postNotificationRead(
        request("/api/v1/notifications/bad-id/read", {
          method: "POST",
          headers: { origin: BASE },
        }),
        withParams({ id: "bad-id" }),
      ),
      404,
      "NOT_FOUND",
    );

    const afterReadCount = await getUnreadCount(
      request("/api/v1/notifications/unread-count"),
    );
    expect(
      await responseData<{ unreadCount: number }>(afterReadCount),
    ).toEqual({ unreadCount: 1 });

    const readAll = await postNotificationReadAll(
      request("/api/v1/notifications/read-all", {
        method: "POST",
        headers: { origin: BASE },
      }),
    );
    expect(readAll.status).toBe(200);
    expect(
      await responseData<{ updated: number; unreadCount: number }>(readAll),
    ).toEqual({ updated: 1, unreadCount: 0 });
    const readAllAgain = await postNotificationReadAll(
      request("/api/v1/notifications/read-all", {
        method: "POST",
        headers: { origin: BASE },
      }),
    );
    expect(
      await responseData<{ updated: number; unreadCount: number }>(readAllAgain),
    ).toEqual({ updated: 0, unreadCount: 0 });

    const unreadAfter = await getNotifications(
      request("/api/v1/notifications?unreadOnly=true"),
    );
    const unreadAfterData = await responseData<{
      items: unknown[];
      unreadCount: number;
    }>(unreadAfter);
    expect(unreadAfterData.items).toHaveLength(0);
    expect(unreadAfterData.unreadCount).toBe(0);

    // Another user's notifications remain untouched and isolated.
    const bRecord = await prisma.notification.findUniqueOrThrow({
      where: { id: otherNotification.id },
    });
    expect(bRecord.readAt).toBeNull();
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentB));
    const bUnread = await getUnreadCount(
      request("/api/v1/notifications/unread-count"),
    );
    expect(await responseData<{ unreadCount: number }>(bUnread)).toEqual({
      unreadCount: 1,
    });
    const bList = await getNotifications(request("/api/v1/notifications"));
    const bListData = await responseData<{
      items: Array<{ title: string }>;
    }>(bList);
    expect(bListData.items.map((item) => item.title)).toEqual([
      "API other student",
    ]);

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    const teacherList = await getNotifications(request("/api/v1/notifications"));
    const teacherListData = await responseData<{
      items: Array<{ title: string }>;
    }>(teacherList);
    expect(teacherListData.items.map((item) => item.title)).toEqual([
      "API teacher notice",
    ]);
  });

  it("exposes role-scoped search results without leaking hidden or out-of-scope content", async () => {
    const world = await setupApiWorld();

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));
    const adminResponse = await getSearch(
      request("/api/v1/search?q=Quasar&limit=10"),
    );
    expect(adminResponse.status).toBe(200);
    const adminResult = await responseData<{
      query: string;
      role: string;
      total: number;
      groups: Array<{
        key: string;
        items: Array<{ id: string; href: string; title: string }>;
      }>;
    }>(adminResponse);
    expect(adminResult.query).toBe("Quasar");
    expect(adminResult.role).toBe("SUPER_ADMIN");
    expect(adminResult.groups.map((group) => group.key)).toEqual([
      "students",
      "teachers",
      "departments",
      "labs",
      "assignments",
      "problems",
      "announcements",
    ]);
    expect(
      groupItems(adminResult, "students").some(
        (item) => item.id === world.studentA.student.id,
      ),
    ).toBe(true);
    expect(
      groupItems(adminResult, "teachers").some(
        (item) => item.id === world.teacher.teacher.id,
      ),
    ).toBe(true);
    expect(
      groupItems(adminResult, "departments").map((item) => item.id).sort(),
    ).toEqual([world.department.id, world.ece.id].sort());
    expect(
      groupItems(adminResult, "labs").map((item) => item.id).sort(),
    ).toEqual([world.lab.id, world.secondLab.id].sort());
    expect(
      groupItems(adminResult, "assignments").map((item) => item.id).sort(),
    ).toEqual([world.assignmentA.id, world.assignmentB.id].sort());
    expect(
      groupItems(adminResult, "problems").map((item) => item.id).sort(),
    ).toEqual([world.problemA.id, world.problemB.id].sort());
    expect(groupItems(adminResult, "announcements")).toHaveLength(7);
    expect(
      groupItems(adminResult, "students")[0]?.href.startsWith("/admin/students/"),
    ).toBe(true);
    expect(
      groupItems(adminResult, "announcements")[0]?.href.startsWith(
        "/admin/announcements?q=",
      ),
    ).toBe(true);
    const adminSerialized = JSON.stringify(adminResult);
    expect(adminSerialized).not.toContain(HIDDEN_INPUT);
    expect(adminSerialized).not.toContain(HIDDEN_OUTPUT);
    const hiddenResponse = await getSearch(
      request("/api/v1/search?q=SECRET_API_HIDDEN"),
    );
    expect(hiddenResponse.status).toBe(200);
    expect(
      await responseData<{ total: number; groups: unknown[] }>(hiddenResponse),
    ).toMatchObject({ total: 0, groups: [] });

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    const teacherResponse = await getSearch(
      request("/api/v1/search?q=Quasar&limit=10"),
    );
    expect(teacherResponse.status).toBe(200);
    const teacherResult = await responseData<{
      role: string;
      groups: Array<{
        key: string;
        items: Array<{ id: string; href: string }>;
      }>;
    }>(teacherResponse);
    expect(teacherResult.role).toBe("TEACHER");
    expect(teacherResult.groups.map((group) => group.key)).toEqual([
      "students",
      "assignments",
      "problems",
      "announcements",
    ]);
    expect(
      groupItems(teacherResult, "students").map((item) => item.id).sort(),
    ).toEqual([world.studentA.student.id, world.studentB.student.id].sort());
    expect(groupItems(teacherResult, "assignments").map((item) => item.id)).toEqual([
      world.assignmentA.id,
    ]);
    expect(groupItems(teacherResult, "problems").map((item) => item.id)).toEqual([
      world.problemA.id,
    ]);
    expect(
      groupItems(teacherResult, "announcements").map((item) => item.id).sort(),
    ).toEqual(
      [
        world.announcementAll.id,
        world.announcementTeacher.id,
        world.announcementLabA.id,
        world.announcementCse.id,
      ].sort(),
    );
    const teacherSerialized = JSON.stringify(teacherResult);
    expect(teacherSerialized).not.toContain(HIDDEN_INPUT);
    expect(teacherSerialized).not.toContain(world.studentC.student.id);
    expect(teacherSerialized).not.toContain(world.assignmentB.id);
    expect(teacherSerialized).not.toContain(world.problemB.id);
    expect(teacherSerialized).not.toContain(world.announcementLabB.id);
    expect(teacherSerialized).not.toContain(world.announcementEce.id);
    expect(teacherSerialized).not.toContain(world.announcementStudent.id);
    expect(
      groupItems(teacherResult, "students").every((item) =>
        item.href.startsWith("/teacher/students/"),
      ),
    ).toBe(true);
    expect(
      groupItems(teacherResult, "announcements").every(
        (item) => item.href === "/notifications",
      ),
    ).toBe(true);

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    const studentResponse = await getSearch(
      request("/api/v1/search?q=Quasar&limit=10"),
    );
    expect(studentResponse.status).toBe(200);
    const studentResult = await responseData<{
      role: string;
      groups: Array<{
        key: string;
        items: Array<{ id: string; href: string }>;
      }>;
    }>(studentResponse);
    expect(studentResult.role).toBe("STUDENT");
    expect(studentResult.groups.map((group) => group.key)).toEqual([
      "assignments",
      "problems",
      "labs",
      "announcements",
    ]);
    expect(groupItems(studentResult, "assignments").map((item) => item.id)).toEqual([
      world.assignmentA.id,
    ]);
    expect(groupItems(studentResult, "problems").map((item) => item.id)).toEqual([
      world.problemA.id,
    ]);
    expect(groupItems(studentResult, "labs").map((item) => item.id)).toEqual([
      world.lab.id,
    ]);
    expect(
      groupItems(studentResult, "announcements").map((item) => item.id).sort(),
    ).toEqual(
      [
        world.announcementAll.id,
        world.announcementStudent.id,
        world.announcementLabA.id,
        world.announcementCse.id,
      ].sort(),
    );
    const studentSerialized = JSON.stringify(studentResult);
    expect(studentSerialized).not.toContain(HIDDEN_INPUT);
    expect(studentSerialized).not.toContain(world.assignmentB.id);
    expect(studentSerialized).not.toContain(world.problemB.id);
    expect(studentSerialized).not.toContain(world.secondLab.id);
    expect(studentSerialized).not.toContain(world.announcementLabB.id);
    expect(studentSerialized).not.toContain(world.announcementEce.id);
    expect(studentSerialized).not.toContain(world.announcementTeacher.id);
    expect(
      groupItems(studentResult, "assignments").every((item) =>
        item.href.startsWith("/student/assignments/"),
      ),
    ).toBe(true);
    expect(
      groupItems(studentResult, "problems").every((item) =>
        item.href.startsWith("/student/problems/"),
      ),
    ).toBe(true);
    expect(groupItems(studentResult, "labs")[0]?.href).toBe("/student/labs");
    expect(
      groupItems(studentResult, "announcements").every(
        (item) => item.href === "/notifications",
      ),
    ).toBe(true);

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacherWithoutLab));
    await expectError(
      await getSearch(request("/api/v1/search?q=Quasar")),
      403,
      "NO_ACTIVE_LAB",
    );
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentNoProfile));
    await expectError(
      await getSearch(request("/api/v1/search?q=Quasar")),
      403,
      "STUDENT_PROFILE_MISSING",
    );
  });
});
