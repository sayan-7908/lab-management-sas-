import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/prisma";
import { resetDatabase } from "../helpers/db";
import {
  createSubmission,
  setupGradingWorld,
} from "../helpers/grading";
import {
  createAssignmentFixture,
  createProblemFixture,
} from "../helpers/teaching";
import { recalculateAssignmentGradeForStudent } from "@/server/services/grading/engine";

const loadCurrentUserMock = vi.hoisted(() => vi.fn());

vi.mock("@/server/auth/session", () => ({
  loadCurrentUser: loadCurrentUserMock,
}));

import { GET as getTeacherSubmissions } from "@/app/api/v1/teacher/submissions/route";
import { GET as getTeacherSubmission } from "@/app/api/v1/teacher/submissions/[id]/route";
import { GET as getTeacherSubmissionFilterOptions } from "@/app/api/v1/teacher/submissions/filter-options/route";
import { GET as getTeacherGrades } from "@/app/api/v1/teacher/grades/route";
import { GET as getTeacherGrade } from "@/app/api/v1/teacher/grades/[studentId]/route";
import { POST as postTeacherAdjust } from "@/app/api/v1/teacher/grades/[studentId]/adjust/route";
import { POST as postTeacherFeedback } from "@/app/api/v1/teacher/grades/[studentId]/feedback/route";
import { POST as postTeacherFinalize } from "@/app/api/v1/teacher/grades/[studentId]/finalize/route";
import { POST as postTeacherRecalculate } from "@/app/api/v1/teacher/grades/[studentId]/recalculate/route";
import { GET as getTeacherAnalytics } from "@/app/api/v1/teacher/analytics/route";
import { GET as getTeacherExports } from "@/app/api/v1/teacher/exports/route";
import { GET as getAdminGrades } from "@/app/api/v1/admin/grades/route";
import { GET as getAdminGrade } from "@/app/api/v1/admin/grades/[studentId]/route";
import { POST as postAdminAdjust } from "@/app/api/v1/admin/grades/[studentId]/adjust/route";
import { POST as postAdminFeedback } from "@/app/api/v1/admin/grades/[studentId]/feedback/route";
import { POST as postAdminFinalize } from "@/app/api/v1/admin/grades/[studentId]/finalize/route";
import { POST as postAdminRecalculate } from "@/app/api/v1/admin/grades/[studentId]/recalculate/route";
import { GET as getStudentGrades } from "@/app/api/v1/student/grades/route";
import { GET as getStudentGrade } from "@/app/api/v1/student/grades/[assignmentId]/route";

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
): Promise<{ error: { code: string; message: string; details?: unknown } }> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as {
    error: { code: string; message: string; details?: unknown };
  };
  expect(body.error.code).toBe(code);
  return body;
}

function withParams<P extends Record<string, string>>(params: P) {
  return { params: Promise.resolve(params) };
}

describe("grading API integration", () => {
  beforeEach(async () => {
    await resetDatabase();
    loadCurrentUserMock.mockReset();
  });

  it("enforces authentication, role boundaries, password-change guards, and lab errors", async () => {
    const world = await setupGradingWorld();

    loadCurrentUserMock.mockResolvedValue(null);
    await expectError(
      await getTeacherSubmissions(request("/api/v1/teacher/submissions")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getTeacherGrades(request("/api/v1/teacher/grades")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getTeacherAnalytics(request("/api/v1/teacher/analytics")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getTeacherExports(
        request("/api/v1/teacher/exports?type=lab-performance"),
      ),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getAdminGrades(request("/api/v1/admin/grades")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await getStudentGrades(request("/api/v1/student/grades")),
      401,
      "UNAUTHORIZED",
    );
    await expectError(
      await postTeacherAdjust(
        request(
          `/api/v1/teacher/grades/${world.studentA.student.id}/adjust?assignmentId=${world.assignment.id}`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({
              scope: "ASSIGNMENT",
              newScore: 5,
              reason: "Unauthenticated attempt",
            }),
          },
        ),
        withParams({ studentId: world.studentA.student.id }),
      ),
      401,
      "UNAUTHORIZED",
    );

    // Students cannot reach teacher or admin grading endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    await expectError(
      await getTeacherSubmissions(request("/api/v1/teacher/submissions")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getTeacherGrades(request("/api/v1/teacher/grades")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getAdminGrades(request("/api/v1/admin/grades")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getTeacherExports(
        request("/api/v1/teacher/exports?type=lab-performance"),
      ),
      403,
      "FORBIDDEN",
    );

    // Teachers cannot reach admin or student grading endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    await expectError(
      await getAdminGrades(request("/api/v1/admin/grades")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getStudentGrades(request("/api/v1/student/grades")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await postAdminAdjust(
        request(
          `/api/v1/admin/grades/${world.studentA.student.id}/adjust?assignmentId=${world.assignment.id}`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({
              scope: "ASSIGNMENT",
              newScore: 5,
              reason: "Teacher tries admin override",
              overrideReason: "Not allowed here",
            }),
          },
        ),
        withParams({ studentId: world.studentA.student.id }),
      ),
      403,
      "FORBIDDEN",
    );

    // Super admins cannot reach teacher or student grading endpoints.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));
    await expectError(
      await getTeacherSubmissions(request("/api/v1/teacher/submissions")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getTeacherGrades(request("/api/v1/teacher/grades")),
      403,
      "FORBIDDEN",
    );
    await expectError(
      await getStudentGrades(request("/api/v1/student/grades")),
      403,
      "FORBIDDEN",
    );
    const adminList = await getAdminGrades(request("/api/v1/admin/grades"));
    expect(adminList.status).toBe(200);

    // Password-change-required blocks grading endpoints.
    loadCurrentUserMock.mockResolvedValue({
      ...sessionFor(world.teacher),
      mustChangePassword: true,
    });
    await expectError(
      await getTeacherGrades(request("/api/v1/teacher/grades")),
      403,
      "PASSWORD_CHANGE_REQUIRED",
    );
    await expectError(
      await getTeacherSubmissions(request("/api/v1/teacher/submissions")),
      403,
      "PASSWORD_CHANGE_REQUIRED",
    );

    // A teacher with no active lab receives the explicit NO_ACTIVE_LAB error.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacherWithoutLab));
    await expectError(
      await getTeacherGrades(request("/api/v1/teacher/grades")),
      403,
      "NO_ACTIVE_LAB",
    );
    await expectError(
      await getTeacherAnalytics(request("/api/v1/teacher/analytics")),
      403,
      "NO_ACTIVE_LAB",
    );

    // A student user without a profile gets the explicit profile error.
    const noProfile = await prisma.user.create({
      data: {
        name: "No Profile",
        email: "grading-no-profile@test.local",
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
    await expectError(
      await getStudentGrades(request("/api/v1/student/grades")),
      403,
      "STUDENT_PROFILE_MISSING",
    );
  });

  it("serves lab-scoped submission review, redaction, gradebook, analytics, and exports with CSRF and validation", async () => {
    const world = await setupGradingWorld();
    const visibleCase = world.problemOne.testCases.find((test) => !test.isHidden)!;
    const hiddenCase = world.problemOne.testCases.find((test) => test.isHidden)!;
    const accepted = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:00:00.000Z"),
      stdout: "TOP-LEVEL-GRADED-STDOUT",
      sourceCode: "print('accepted')",
    });
    await prisma.submissionResult.createMany({
      data: [
        {
          submissionId: accepted.id,
          testCaseId: visibleCase.id,
          order: 1,
          verdict: "ACCEPTED",
          isHiddenSnapshot: false,
          stdout: "VISIBLE-STDOUT-OK",
        },
        {
          submissionId: accepted.id,
          testCaseId: hiddenCase.id,
          order: 2,
          verdict: "ACCEPTED",
          isHiddenSnapshot: true,
          stdout: "HIDDEN-SECRET-STDOUT",
          stderr: "HIDDEN-SECRET-STDERR",
        },
      ],
    });
    const wrong = await createSubmission({
      studentId: world.studentB.student.id,
      problemId: world.problemTwo.id,
      assignmentQuestionId: world.questionTwo.id,
      labId: world.lab.id,
      status: "WRONG_ANSWER",
      submittedAt: new Date("2027-01-10T11:00:00.000Z"),
    });
    await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentA.student.id,
    );
    await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentB.student.id,
    );

    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));

    // Submission list with filters and meta envelope.
    const listResponse = await getTeacherSubmissions(
      request(
        `/api/v1/teacher/submissions?assignmentId=${world.assignment.id}&status=ACCEPTED&page=1&pageSize=10`,
      ),
    );
    expect(listResponse.status).toBe(200);
    expect(listResponse.headers.get("cache-control")).toContain("no-store");
    const listBody = (await listResponse.json()) as {
      data: {
        lab: { id: string };
        items: Array<{ id: string }>;
      };
      meta: { total: number; page: number; pageSize: number };
    };
    expect(listBody.data.lab.id).toBe(world.lab.id);
    expect(listBody.data.items.map((entry) => entry.id)).toEqual([accepted.id]);
    expect(listBody.meta).toMatchObject({ total: 1, page: 1, pageSize: 10 });

    // Invalid query and malformed IDs are rejected with the validation envelope.
    const invalidQuery = await expectError(
      await getTeacherSubmissions(
        request("/api/v1/teacher/submissions?from=2027-01-10&to=2027-01-01"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    expect(Array.isArray(invalidQuery.error.details)).toBe(true);
    await expectError(
      await getTeacherSubmission(request("/api/v1/teacher/submissions/not-a-uuid"), withParams({ id: "not-a-uuid" })),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getTeacherSubmission(
        request("/api/v1/teacher/submissions/00000000-0000-4000-8000-000000000000"),
        withParams({ id: "00000000-0000-4000-8000-000000000000" }),
      ),
      404,
      "NOT_FOUND",
    );

    // Submission detail redacts hidden test data and top-level graded output.
    const detailResponse = await getTeacherSubmission(
      request(`/api/v1/teacher/submissions/${accepted.id}`),
      withParams({ id: accepted.id }),
    );
    expect(detailResponse.status).toBe(200);
    const detailText = await detailResponse.text();
    expect(detailText).toContain("VISIBLE-STDOUT-OK");
    expect(detailText).toContain("visible-one");
    expect(detailText).not.toContain("hidden-one");
    expect(detailText).not.toContain("hidden-out-one");
    expect(detailText).not.toContain("HIDDEN-SECRET-STDOUT");
    expect(detailText).not.toContain("HIDDEN-SECRET-STDERR");
    expect(detailText).not.toContain("TOP-LEVEL-GRADED-STDOUT");
    const detailBody = JSON.parse(detailText) as {
      data: { submission: { id: string; results: unknown[] }; comparison: unknown };
    };
    expect(detailBody.data.submission.id).toBe(accepted.id);
    expect(detailBody.data.submission.results).toHaveLength(2);
    expect(detailBody.data.comparison).toBeNull();

    // Cross-student comparison is not permitted; cross-student attempt metadata is.
    await expectError(
      await getTeacherSubmission(
        request(
          `/api/v1/teacher/submissions/${accepted.id}?compareId=${wrong.id}`,
        ),
        withParams({ id: accepted.id }),
      ),
      404,
      "NOT_FOUND",
    );

    const filterResponse = await getTeacherSubmissionFilterOptions(
      request("/api/v1/teacher/submissions/filter-options"),
    );
    expect(filterResponse.status).toBe(200);
    const filterBody = (await filterResponse.json()) as {
      data: { lab: { id: string }; assignments: Array<{ id: string }> };
    };
    expect(filterBody.data.lab.id).toBe(world.lab.id);
    expect(filterBody.data.assignments.map((entry) => entry.id)).toContain(
      world.assignment.id,
    );

    // Gradebook includes both assigned students with live totals.
    const gradebookResponse = await getTeacherGrades(
      request(
        `/api/v1/teacher/grades?assignmentId=${world.assignment.id}&sort=student&order=asc`,
      ),
    );
    expect(gradebookResponse.status).toBe(200);
    const gradebookBody = (await gradebookResponse.json()) as {
      data: {
        lab: { id: string };
        assignment: { id: string; totalPoints: number };
        items: Array<{ studentId: string; status: string }>;
      };
      meta: { total: number };
    };
    expect(gradebookBody.data.lab.id).toBe(world.lab.id);
    expect(gradebookBody.data.assignment).toMatchObject({
      id: world.assignment.id,
      totalPoints: 30,
    });
    expect(gradebookBody.data.items).toHaveLength(2);
    expect(gradebookBody.meta.total).toBe(2);

    await expectError(
      await getTeacherGrades(request("/api/v1/teacher/grades?pageSize=500")),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getTeacherGrades(
        request(
          `/api/v1/teacher/grades?assignmentId=00000000-0000-4000-8000-000000000000`,
        ),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherGrade(
        request(
          `/api/v1/teacher/grades/00000000-0000-4000-8000-000000000000?assignmentId=${world.assignment.id}`,
        ),
        withParams({ studentId: "00000000-0000-4000-8000-000000000000" }),
      ),
      404,
      "NOT_FOUND",
    );

    // Grade detail for own lab succeeds.
    const gradeResponse = await getTeacherGrade(
      request(
        `/api/v1/teacher/grades/${world.studentA.student.id}?assignmentId=${world.assignment.id}`,
      ),
      withParams({ studentId: world.studentA.student.id }),
    );
    expect(gradeResponse.status).toBe(200);
    const gradeBody = (await gradeResponse.json()) as {
      data: { lab: { id: string }; grade: { finalScore: number } };
    };
    expect(gradeBody.data.lab.id).toBe(world.lab.id);
    expect(gradeBody.data.grade.finalScore).toBe(20);

    // Teacher analytics are live and reject foreign assignment IDs.
    const analyticsResponse = await getTeacherAnalytics(
      request("/api/v1/teacher/analytics"),
    );
    expect(analyticsResponse.status).toBe(200);
    const analyticsBody = (await analyticsResponse.json()) as {
      data: {
        lab: { id: string };
        summary: { activeStudents: number; submissionCount: number };
      };
    };
    expect(analyticsBody.data.lab.id).toBe(world.lab.id);
    expect(analyticsBody.data.summary).toMatchObject({
      activeStudents: 2,
      submissionCount: 2,
    });
    await expectError(
      await getTeacherAnalytics(
        request(
          `/api/v1/teacher/analytics?assignmentId=00000000-0000-4000-8000-000000000000`,
        ),
      ),
      404,
      "NOT_FOUND",
    );

    // CSV export: attachment, no hidden data, audit row.
    const csvResponse = await getTeacherExports(
      request(
        `/api/v1/teacher/exports?type=assignment-results&format=csv&assignmentId=${world.assignment.id}`,
      ),
    );
    expect(csvResponse.status).toBe(200);
    expect(csvResponse.headers.get("content-type")).toContain("text/csv");
    expect(csvResponse.headers.get("content-disposition")).toContain(
      "attachment; filename=\"assignment-results-grading-assignment-",
    );
    const csvText = await csvResponse.text();
    expect(csvText).toContain("Student ID,Roll Number,Student Name");
    expect(csvText).toContain("STU-5001");
    expect(csvText).toContain("Aarav Mehta");
    expect(csvText).not.toContain("hidden-one");
    expect(csvText).not.toContain("hidden-out-one");
    expect(
      await prisma.auditLog.count({
        where: {
          action: "ASSIGNMENT_RESULTS_EXPORTED",
          entityId: world.assignment.id,
        },
      }),
    ).toBe(1);

    // PDF export: attachment headers and PDF magic bytes.
    const pdfResponse = await getTeacherExports(
      request("/api/v1/teacher/exports?type=lab-performance&format=pdf"),
    );
    expect(pdfResponse.status).toBe(200);
    expect(pdfResponse.headers.get("content-type")).toContain("application/pdf");
    expect(pdfResponse.headers.get("content-disposition")).toContain(
      "attachment; filename=\"lab-performance-lab-a-",
    );
    const pdfBytes = new Uint8Array(await pdfResponse.arrayBuffer());
    const pdfText = new TextDecoder("latin1").decode(pdfBytes);
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText).toContain("Lab Performance: Alpha Lab");
    expect(pdfText).toContain("Grading Assignment");
    expect(
      await prisma.auditLog.count({
        where: { action: "LAB_PERFORMANCE_EXPORTED", entityId: world.lab.id },
      }),
    ).toBe(1);

    await expectError(
      await getTeacherExports(
        request("/api/v1/teacher/exports?type=assignment-results"),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getTeacherExports(
        request(
          "/api/v1/teacher/exports?type=assignment-results&assignmentId=00000000-0000-4000-8000-000000000000",
        ),
      ),
      404,
      "NOT_FOUND",
    );

    // Mutations enforce CSRF origin, JSON content type, and body validation.
    const adjustUrl = `/api/v1/teacher/grades/${world.studentA.student.id}/adjust?assignmentId=${world.assignment.id}`;
    const params = withParams({ studentId: world.studentA.student.id });
    const adjustBody = JSON.stringify({
      scope: "ASSIGNMENT",
      newScore: 18,
      reason: "Reviewed theory answer",
    });
    await expectError(
      await postTeacherAdjust(
        request(adjustUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: adjustBody,
        }),
        params,
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await postTeacherAdjust(
        request(adjustUrl, {
          method: "POST",
          headers: jsonHeaders({ origin: "https://evil.example" }),
          body: adjustBody,
        }),
        params,
      ),
      403,
      "CSRF_ORIGIN_MISMATCH",
    );
    await expectError(
      await postTeacherAdjust(
        request(adjustUrl, {
          method: "POST",
          headers: { origin: BASE, "content-type": "text/plain" },
          body: adjustBody,
        }),
        params,
      ),
      415,
      "UNSUPPORTED_MEDIA_TYPE",
    );
    const invalidMarks = await expectError(
      await postTeacherAdjust(
        request(adjustUrl, {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            scope: "ASSIGNMENT",
            newScore: 31,
            reason: "Out of range marks",
          }),
        }),
        params,
      ),
      422,
      "VALIDATION_ERROR",
    );
    expect(Array.isArray(invalidMarks.error.details)).toBe(true);
    await expectError(
      await postTeacherAdjust(
        request(
          `/api/v1/teacher/grades/${world.studentA.student.id}/adjust`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: adjustBody,
          },
        ),
        params,
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await postTeacherAdjust(
        request(
          `/api/v1/teacher/grades/not-a-uuid/adjust?assignmentId=${world.assignment.id}`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: adjustBody,
          },
        ),
        withParams({ studentId: "not-a-uuid" }),
      ),
      422,
      "VALIDATION_ERROR",
    );

    const adjustedResponse = await postTeacherAdjust(
      request(adjustUrl, {
        method: "POST",
        headers: jsonHeaders(),
        body: adjustBody,
      }),
      params,
    );
    expect(adjustedResponse.status).toBe(200);
    const adjustedBody = (await adjustedResponse.json()) as {
      data: {
        gradeId: string;
        grade: { status: string; finalScore: number };
      };
    };
    expect(adjustedBody.data.grade).toMatchObject({
      status: "NEEDS_REVIEW",
      finalScore: 18,
    });
    expect(
      await prisma.auditLog.count({
        where: {
          action: "GRADE_MARKS_ADJUSTED",
          entityId: adjustedBody.data.gradeId,
        },
      }),
    ).toBe(1);

    const feedbackResponse = await postTeacherFeedback(
      request(
        `/api/v1/teacher/grades/${world.studentA.student.id}/feedback?assignmentId=${world.assignment.id}`,
        {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            feedback: "Good work on the lab.",
            questionFeedback: [
              {
                assignmentQuestionId: world.questionOne.id,
                feedback: "Clean implementation.",
              },
            ],
          }),
        },
      ),
      params,
    );
    expect(feedbackResponse.status).toBe(200);
    await expectError(
      await postTeacherFeedback(
        request(
          `/api/v1/teacher/grades/${world.studentA.student.id}/feedback?assignmentId=${world.assignment.id}`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({}),
          },
        ),
        params,
      ),
      422,
      "VALIDATION_ERROR",
    );

    const recalcResponse = await postTeacherRecalculate(
      request(
        `/api/v1/teacher/grades/${world.studentA.student.id}/recalculate?assignmentId=${world.assignment.id}`,
        {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({}),
        },
      ),
      params,
    );
    expect(recalcResponse.status).toBe(200);
    const recalcBody = (await recalcResponse.json()) as {
      data: { grade: { finalScore: number; status: string } };
    };
    expect(recalcBody.data.grade).toMatchObject({
      status: "NEEDS_REVIEW",
      finalScore: 18,
    });

    const finalizeResponse = await postTeacherFinalize(
      request(
        `/api/v1/teacher/grades/${world.studentA.student.id}/finalize?assignmentId=${world.assignment.id}`,
        {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({ feedback: "Finalized feedback." }),
        },
      ),
      params,
    );
    expect(finalizeResponse.status).toBe(200);
    const finalizeBody = (await finalizeResponse.json()) as {
      data: { grade: { status: string; finalScore: number } };
    };
    expect(finalizeBody.data.grade).toMatchObject({
      status: "REVIEWED",
      finalScore: 18,
    });

    // Finalized grades reject further teacher modifications.
    await expectError(
      await postTeacherAdjust(
        request(adjustUrl, {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            scope: "ASSIGNMENT",
            newScore: 19,
            reason: "Late change after finalization",
          }),
        }),
        params,
      ),
      409,
      "GRADE_FINALIZED",
    );
    await expectError(
      await postTeacherFinalize(
        request(
          `/api/v1/teacher/grades/${world.studentA.student.id}/finalize?assignmentId=${world.assignment.id}`,
          {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({}),
          },
        ),
        params,
      ),
      409,
      "GRADE_FINALIZED",
    );

    // Teacher scope: another lab's teacher receives 404s and cannot export or review.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.secondTeacher));
    await expectError(
      await getTeacherSubmission(
        request(`/api/v1/teacher/submissions/${accepted.id}`),
        withParams({ id: accepted.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherGrade(
        request(
          `/api/v1/teacher/grades/${world.studentA.student.id}?assignmentId=${world.assignment.id}`,
        ),
        withParams({ studentId: world.studentA.student.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherGrades(
        request(`/api/v1/teacher/grades?assignmentId=${world.assignment.id}`),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getTeacherExports(
        request(
          `/api/v1/teacher/exports?type=assignment-results&assignmentId=${world.assignment.id}`,
        ),
      ),
      404,
      "NOT_FOUND",
    );

    // Teacher-supplied lab/student identifiers cannot escape the active lab.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    const spoofedList = await getTeacherSubmissions(
      request(
        `/api/v1/teacher/submissions?labId=${world.secondLab.id}&studentId=${world.studentB.student.id}`,
      ),
    );
    expect(spoofedList.status).toBe(200);
    const spoofedBody = (await spoofedList.json()) as {
      data: { lab: { id: string }; items: Array<{ id: string }> };
    };
    expect(spoofedBody.data.lab.id).toBe(world.lab.id);
    expect(spoofedBody.data.items.map((entry) => entry.id)).toEqual([wrong.id]);
    const spoofedGradebook = await getTeacherGrades(
      request(
        `/api/v1/teacher/grades?labId=${world.secondLab.id}&assignmentId=${world.assignment.id}`,
      ),
    );
    expect(spoofedGradebook.status).toBe(200);
    const spoofedGradebookBody = (await spoofedGradebook.json()) as {
      data: { lab: { id: string }; items: unknown[] };
    };
    expect(spoofedGradebookBody.data.lab.id).toBe(world.lab.id);
    expect(spoofedGradebookBody.data.items).toHaveLength(2);
  });

  it("supports audited admin overrides and strict own-record student evaluation", async () => {
    const world = await setupGradingWorld();
    await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:00:00.000Z"),
    });
    await createSubmission({
      studentId: world.studentB.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:05:00.000Z"),
    });
    for (const student of [world.studentA, world.studentB]) {
      await recalculateAssignmentGradeForStudent(
        world.assignment.id,
        student.student.id,
      );
    }

    // Teacher finalizes student A's grade; student B remains unreviewed.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.teacher));
    const teacherFinalize = await postTeacherFinalize(
      request(
        `/api/v1/teacher/grades/${world.studentA.student.id}/finalize?assignmentId=${world.assignment.id}`,
        {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({ feedback: "Finalized by teacher." }),
        },
      ),
      withParams({ studentId: world.studentA.student.id }),
    );
    expect(teacherFinalize.status).toBe(200);

    // Admin list and detail are global; filters work.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.admin));
    const adminListResponse = await getAdminGrades(
      request(`/api/v1/admin/grades?labId=${world.lab.id}&q=Aarav`),
    );
    expect(adminListResponse.status).toBe(200);
    const adminListBody = (await adminListResponse.json()) as {
      data: Array<{
        student: { id: string };
        assignment: { id: string };
        status: string;
        finalScore: number;
      }>;
      meta: { total: number };
    };
    expect(adminListBody.meta.total).toBe(1);
    expect(adminListBody.data[0]).toMatchObject({
      student: { id: world.studentA.student.id },
      assignment: { id: world.assignment.id },
      status: "REVIEWED",
      finalScore: 20,
    });
    await expectError(
      await getAdminGrades(request("/api/v1/admin/grades?page=0")),
      422,
      "VALIDATION_ERROR",
    );

    const adminDetailResponse = await getAdminGrade(
      request(
        `/api/v1/admin/grades/${world.studentA.student.id}?assignmentId=${world.assignment.id}`,
      ),
      withParams({ studentId: world.studentA.student.id }),
    );
    expect(adminDetailResponse.status).toBe(200);
    const adminDetailBody = (await adminDetailResponse.json()) as {
      data: {
        assignment: { id: string; labId: string };
        grade: { status: string; finalScore: number };
      };
    };
    expect(adminDetailBody.data.assignment).toMatchObject({
      id: world.assignment.id,
      labId: world.lab.id,
    });
    expect(adminDetailBody.data.grade).toMatchObject({
      status: "REVIEWED",
      finalScore: 20,
    });

    // Admin override requires CSRF and an explicit override reason.
    const adminAdjustUrl = `/api/v1/admin/grades/${world.studentA.student.id}/adjust?assignmentId=${world.assignment.id}`;
    const adminParams = withParams({ studentId: world.studentA.student.id });
    const overrideBody = JSON.stringify({
      scope: "ASSIGNMENT",
      newScore: 24,
      reason: "Committee reviewed bonus work",
      overrideReason: "Approved by examination committee",
    });
    await expectError(
      await postAdminAdjust(
        request(adminAdjustUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: overrideBody,
        }),
        adminParams,
      ),
      403,
      "CSRF_ORIGIN_MISSING",
    );
    await expectError(
      await postAdminAdjust(
        request(adminAdjustUrl, {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            scope: "ASSIGNMENT",
            newScore: 24,
            reason: "Committee reviewed bonus work",
          }),
        }),
        adminParams,
      ),
      422,
      "OVERRIDE_REASON_REQUIRED",
    );
    await expectError(
      await postAdminAdjust(
        request(adminAdjustUrl, {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            scope: "ASSIGNMENT",
            newScore: 10,
            reason: "Too low for override test",
            overrideReason: "tiny",
          }),
        }),
        adminParams,
      ),
      422,
      "VALIDATION_ERROR",
    );
    const overrideResponse = await postAdminAdjust(
      request(adminAdjustUrl, {
        method: "POST",
        headers: jsonHeaders(),
        body: overrideBody,
      }),
      adminParams,
    );
    expect(overrideResponse.status).toBe(200);
    const overrideData = (await overrideResponse.json()) as {
      data: { gradeId: string; grade: { status: string; finalScore: number } };
    };
    expect(overrideData.data.grade).toMatchObject({
      status: "REVIEWED",
      finalScore: 24,
    });
    const overrideAudit = await prisma.auditLog.findFirstOrThrow({
      where: {
        action: "GRADE_OVERRIDE_MARKS_ADJUSTED",
        entityId: overrideData.data.gradeId,
      },
    });
    expect(overrideAudit.actorId).toBe(world.admin.user.id);
    expect(overrideAudit.metadata).toMatchObject({
      previousMarks: 20,
      updatedMarks: 24,
      reason: "Committee reviewed bonus work",
      overrideReason: "Approved by examination committee",
    });

    // Admin feedback, recalculate, and finalize overrides are audited too.
    const adminFeedback = await postAdminFeedback(
      request(
        `/api/v1/admin/grades/${world.studentA.student.id}/feedback?assignmentId=${world.assignment.id}`,
        {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            feedback: "Moderated feedback.",
            overrideReason: "Correction requested by committee",
          }),
        },
      ),
      adminParams,
    );
    expect(adminFeedback.status).toBe(200);
    const adminRecalculate = await postAdminRecalculate(
      request(
        `/api/v1/admin/grades/${world.studentA.student.id}/recalculate?assignmentId=${world.assignment.id}`,
        {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            overrideReason: "Recalculate after committee correction",
          }),
        },
      ),
      adminParams,
    );
    expect(adminRecalculate.status).toBe(200);
    const adminFinalize = await postAdminFinalize(
      request(
        `/api/v1/admin/grades/${world.studentA.student.id}/finalize?assignmentId=${world.assignment.id}`,
        {
          method: "POST",
          headers: jsonHeaders(),
          body: JSON.stringify({
            overrideReason: "Re-recording finalization details",
          }),
        },
      ),
      adminParams,
    );
    expect(adminFinalize.status).toBe(200);
    for (const action of [
      "GRADE_OVERRIDE_FEEDBACK_UPDATED",
      "GRADE_OVERRIDE_RECALCULATED",
      "GRADE_OVERRIDE_FINALIZATION_UPDATED",
    ]) {
      expect(
        await prisma.auditLog.count({
          where: { action, entityId: overrideData.data.gradeId },
        }),
      ).toBe(1);
    }

    // Student A sees only their own finalized grade, with marks revealed.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentA));
    const studentListResponse = await getStudentGrades(
      request(
        `/api/v1/student/grades?studentId=${world.studentB.student.id}`,
      ),
    );
    expect(studentListResponse.status).toBe(200);
    const studentListText = await studentListResponse.text();
    const studentListBody = JSON.parse(studentListText) as {
      data: {
        student: { id: string };
        items: Array<{
          assignmentId: string;
          status: string;
          marksVisible: boolean;
          finalScore: number | null;
          feedback: string | null;
        }>;
      };
      meta: { total: number };
    };
    expect(studentListBody.data.student.id).toBe(world.studentA.student.id);
    expect(studentListBody.data.items).toHaveLength(1);
    expect(studentListBody.data.items[0]).toMatchObject({
      assignmentId: world.assignment.id,
      status: "REVIEWED",
      marksVisible: true,
      finalScore: 24,
      feedback: "Moderated feedback.",
    });
    expect(studentListText).not.toContain(world.studentB.student.id);
    expect(studentListText).not.toContain("Bhavna Rao");
    expect(studentListText).not.toContain("Committee reviewed bonus work");
    expect(studentListText).not.toContain("Approved by examination committee");
    expect(studentListText).not.toContain("hidden-one");
    expect(studentListText).not.toContain("hidden-out-one");

    const studentDetailResponse = await getStudentGrade(
      request(`/api/v1/student/grades/${world.assignment.id}`),
      withParams({ assignmentId: world.assignment.id }),
    );
    expect(studentDetailResponse.status).toBe(200);
    const studentDetailText = await studentDetailResponse.text();
    const studentDetailBody = JSON.parse(studentDetailText) as {
      data: {
        student: { id: string };
        grade: {
          status: string;
          marksVisible: boolean;
          finalScore: number | null;
          feedback: string | null;
          history: Array<{ type: string }>;
        };
        questions: Array<{ autoScore: number | null }>;
      };
    };
    expect(studentDetailBody.data.student.id).toBe(world.studentA.student.id);
    expect(studentDetailBody.data.grade).toMatchObject({
      status: "REVIEWED",
      marksVisible: true,
      finalScore: 24,
      feedback: "Moderated feedback.",
    });
    expect(
      studentDetailBody.data.grade.history.some(
        (entry) => entry.type === "MANUAL",
      ),
    ).toBe(true);
    expect(studentDetailText).not.toContain("Committee reviewed bonus work");
    expect(studentDetailText).not.toContain("Approved by examination committee");
    expect(studentDetailText).not.toContain(world.admin.user.id);
    expect(studentDetailText).not.toContain("hidden-one");
    expect(studentDetailText).not.toContain("hidden-out-one");

    await expectError(
      await getStudentGrade(
        request("/api/v1/student/grades/not-a-uuid"),
        withParams({ assignmentId: "not-a-uuid" }),
      ),
      422,
      "VALIDATION_ERROR",
    );
    await expectError(
      await getStudentGrade(
        request("/api/v1/student/grades/00000000-0000-4000-8000-000000000000"),
        withParams({ assignmentId: "00000000-0000-4000-8000-000000000000" }),
      ),
      404,
      "NOT_FOUND",
    );

    // Student B still has an unreviewed grade: marks and feedback remain hidden
    // and no other student's data leaks.
    loadCurrentUserMock.mockResolvedValue(sessionFor(world.studentB));
    const bListResponse = await getStudentGrades(
      request("/api/v1/student/grades"),
    );
    expect(bListResponse.status).toBe(200);
    const bListText = await bListResponse.text();
    const bListBody = JSON.parse(bListText) as {
      data: {
        student: { id: string };
        items: Array<{
          status: string;
          marksVisible: boolean;
          finalScore: number | null;
          feedback: string | null;
        }>;
      };
    };
    expect(bListBody.data.student.id).toBe(world.studentB.student.id);
    expect(bListBody.data.items).toHaveLength(1);
    expect(bListBody.data.items[0]).toMatchObject({
      status: "AUTO_GRADED",
      marksVisible: false,
      finalScore: null,
      feedback: null,
    });
    expect(bListText).not.toContain(world.studentA.student.id);
    expect(bListText).not.toContain("Aarav Mehta");

    // Draft and untargeted assignments never expose grades to students.
    const otherBatch = await prisma.batch.create({
      data: {
        code: "2026-CSE-Z",
        name: "CSE Batch Z",
        departmentId: world.department.id,
        admissionYear: 2026,
        entrySessionId: world.session.id,
      },
    });
    const draft = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft Hidden Grade",
      status: "DRAFT",
      questions: [{ problemId: world.problemOne.id, points: 10 }],
    });
    const untargeted = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Other Batch Grade",
      status: "PUBLISHED",
      batchIds: [otherBatch.id],
      questions: [{ problemId: world.problemOne.id, points: 10 }],
    });
    for (const assignment of [draft, untargeted]) {
      await prisma.assignmentGrade.create({
        data: {
          assignmentId: assignment.id,
          studentId: world.studentB.student.id,
          status: "AUTO_GRADED",
          autoScore: 10,
          finalScore: 10,
          feedback: "Private draft feedback",
        },
      });
    }
    const filteredList = await getStudentGrades(
      request("/api/v1/student/grades"),
    );
    expect(filteredList.status).toBe(200);
    const filteredBody = (await filteredList.json()) as {
      data: { items: Array<{ assignmentId: string }> };
    };
    expect(filteredBody.data.items.map((entry) => entry.assignmentId)).toEqual([
      world.assignment.id,
    ]);
    await expectError(
      await getStudentGrade(
        request(`/api/v1/student/grades/${draft.id}`),
        withParams({ assignmentId: draft.id }),
      ),
      404,
      "NOT_FOUND",
    );
    await expectError(
      await getStudentGrade(
        request(`/api/v1/student/grades/${untargeted.id}`),
        withParams({ assignmentId: untargeted.id }),
      ),
      404,
      "NOT_FOUND",
    );

    // Student assigned to a second lab/teacher still sees only own data.
    const otherLabProblem = await createProblemFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Grade Problem",
      slug: `other-lab-grade-${Math.random().toString(36).slice(2, 8)}`,
      status: "PUBLISHED",
      visibility: "LAB",
    });
    const otherLabAssignment = await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Grade Assignment",
      status: "PUBLISHED",
      questions: [{ problemId: otherLabProblem.id, points: 5 }],
    });
    await prisma.assignmentGrade.create({
      data: {
        assignmentId: otherLabAssignment.id,
        studentId: world.studentA.student.id,
        status: "AUTO_GRADED",
        autoScore: 5,
        finalScore: 5,
      },
    });
    await expectError(
      await getStudentGrade(
        request(`/api/v1/student/grades/${otherLabAssignment.id}`),
        withParams({ assignmentId: otherLabAssignment.id }),
      ),
      404,
      "NOT_FOUND",
    );
  });
});
