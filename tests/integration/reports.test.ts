import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import { exportAdminReport } from "@/server/services/admin/reports";
import type { AdminServiceContext } from "@/server/services/admin/shared";
import { exportTeacherReport } from "@/server/services/grading/reports";
import {
  createAssignmentFixture,
  createProblemFixture,
  createStudentAccount,
  enrollStudentInLab,
  expectAppError,
  setupTeachingWorld,
  teachingContext,
} from "../helpers/teaching";
import { createSubmission } from "../helpers/grading";
import { resetDatabase } from "../helpers/db";

const MALICIOUS_NAME = '=HYPERLINK("http://evil.example","click")';
const NEUTRALIZED_NAME = `"'=HYPERLINK(""http://evil.example"",""click"")"`;
const HIDDEN_INPUT = "SECRET_REPORT_HIDDEN_INPUT_99";
const HIDDEN_OUTPUT = "SECRET_REPORT_HIDDEN_OUTPUT_99";
const HIDDEN_LAB_B = "SECRET_REPORT_LAB_B_HIDDEN_99";

function adminContext(actorId: string): AdminServiceContext {
  return {
    actorId,
    actorRole: "SUPER_ADMIN",
    ipAddress: "203.0.113.40",
    userAgent: "Vitest/Reports",
    requestId: "reports-test-request",
  };
}

async function setupReportsWorld() {
  const world = await setupTeachingWorld();
  const ece = await prisma.department.create({
    data: { code: "ECE", name: "Electronics and Communication Engineering" },
  });
  const studentA = await createStudentAccount({
    email: "report-student-a@test.local",
    name: MALICIOUS_NAME,
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "RP-1001",
    rollNumber: "RP-001",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentA.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentB = await createStudentAccount({
    email: "report-student-b@test.local",
    name: "Bhavna Report",
    departmentId: world.department.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "RP-1002",
    rollNumber: "RP-002",
  });
  await enrollStudentInLab({
    labId: world.lab.id,
    studentId: studentB.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });
  const studentC = await createStudentAccount({
    email: "report-student-c@test.local",
    name: "Chirag Report",
    departmentId: ece.id,
    semesterId: world.semester.id,
    batchId: world.batch.id,
    studentCode: "RP-1003",
    rollNumber: "RP-003",
  });
  await enrollStudentInLab({
    labId: world.secondLab.id,
    studentId: studentC.student.id,
    batchId: world.batch.id,
    academicSessionId: world.session.id,
  });

  const now = new Date();
  const problemA = await createProblemFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Report Problem Alpha",
    slug: "report-problem-alpha",
    status: "PUBLISHED",
    visibility: "LAB",
    testCases: [
      { input: "visible-a\n", expectedOutput: "out-a\n", isHidden: false },
      { input: HIDDEN_INPUT, expectedOutput: HIDDEN_OUTPUT, isHidden: true },
    ],
  });
  const problemB = await createProblemFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    title: "Report Problem Beta",
    slug: "report-problem-beta",
    status: "PUBLISHED",
    visibility: "LAB",
    testCases: [
      { input: "visible-b\n", expectedOutput: "out-b\n", isHidden: false },
      { input: HIDDEN_LAB_B, expectedOutput: "hidden-b\n", isHidden: true },
    ],
  });
  const assignmentA = await createAssignmentFixture({
    labId: world.lab.id,
    createdById: world.teacher.user.id,
    title: "Report Assignment Alpha",
    status: "PUBLISHED",
    startAt: new Date(now.getTime() - 2 * 24 * 60 * 60_000),
    dueAt: new Date(now.getTime() + 2 * 24 * 60 * 60_000),
    batchIds: [world.batch.id],
    questions: [{ problemId: problemA.id, points: 20, order: 1 }],
  });
  const assignmentB = await createAssignmentFixture({
    labId: world.secondLab.id,
    createdById: world.secondTeacher.user.id,
    title: "Report Assignment Beta",
    status: "PUBLISHED",
    startAt: new Date(now.getTime() - 2 * 24 * 60 * 60_000),
    dueAt: new Date(now.getTime() + 2 * 24 * 60 * 60_000),
    batchIds: [world.batch.id],
    questions: [{ problemId: problemB.id, points: 20, order: 1 }],
  });
  const questionA = assignmentA.questions[0]!;
  const questionB = assignmentB.questions[0]!;

  await createSubmission({
    studentId: studentA.student.id,
    problemId: problemA.id,
    assignmentQuestionId: questionA.id,
    status: "ACCEPTED",
    submittedAt: new Date(now.getTime() - 60 * 60_000),
  });
  await createSubmission({
    studentId: studentB.student.id,
    problemId: problemA.id,
    assignmentQuestionId: questionA.id,
    status: "WRONG_ANSWER",
    submittedAt: new Date(now.getTime() - 30 * 60_000),
  });
  await createSubmission({
    studentId: studentC.student.id,
    problemId: problemB.id,
    assignmentQuestionId: questionB.id,
    status: "ACCEPTED",
    submittedAt: new Date(now.getTime() - 45 * 60_000),
  });

  await prisma.assignmentGrade.create({
    data: {
      assignmentId: assignmentA.id,
      studentId: studentA.student.id,
      autoScore: 20,
      finalScore: 15,
      status: "REVIEWED",
      feedback: "Good work on loops.",
      gradedById: world.teacher.user.id,
      finalizedAt: new Date(now.getTime() - 20 * 60_000),
    },
  });
  await prisma.assignmentGrade.create({
    data: {
      assignmentId: assignmentA.id,
      studentId: studentB.student.id,
      autoScore: 0,
      finalScore: 0,
      status: "AUTO_GRADED",
    },
  });

  return {
    ...world,
    ece,
    studentA,
    studentB,
    studentC,
    problemA,
    problemB,
    assignmentA,
    assignmentB,
    questionA,
    questionB,
  };
}

describe("Phase 6 CSV and PDF reports", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("exports scoped admin CSV/PDF reports with BOM, formula protection, and audit records", async () => {
    const world = await setupReportsWorld();
    const context = adminContext(world.admin.user.id);

    const leaderboardCsv = await exportAdminReport(
      {
        type: "leaderboard",
        format: "csv",
        scope: "COLLEGE",
        period: "ALL_TIME",
      },
      context,
      "Audit Admin",
    );
    expect(leaderboardCsv.format).toBe("csv");
    if (leaderboardCsv.format !== "csv") throw new Error("expected csv");
    expect(leaderboardCsv.filename).toMatch(
      /^leaderboard-college-all_time-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    expect(leaderboardCsv.rowCount).toBe(3);
    expect(leaderboardCsv.csv.charCodeAt(0)).toBe(0xfeff);
    expect(leaderboardCsv.csv).toContain(
      "\uFEFFRank,Student ID,Roll Number,Student Name,Department Code,Department,Points,Coding Points,Assignment Points,Consistency Points,Easy Solved,Medium Solved,Hard Solved,Acceptance Rate %\r\n",
    );
    expect(leaderboardCsv.csv).toContain("RP-1001");
    expect(leaderboardCsv.csv).toContain(NEUTRALIZED_NAME);
    expect(leaderboardCsv.csv).not.toContain(`\n${MALICIOUS_NAME}`);
    expect(leaderboardCsv.csv).toContain("RP-1003");
    expect(leaderboardCsv.csv).not.toContain(HIDDEN_INPUT);
    expect(leaderboardCsv.csv).not.toContain(HIDDEN_OUTPUT);

    const leaderboardPdf = await exportAdminReport(
      {
        type: "leaderboard",
        format: "pdf",
        scope: "COLLEGE",
        period: "ALL_TIME",
      },
      context,
      "Audit Admin",
    );
    expect(leaderboardPdf.format).toBe("pdf");
    if (leaderboardPdf.format !== "pdf") throw new Error("expected pdf");
    expect(leaderboardPdf.filename).toMatch(
      /^leaderboard-college-all_time-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    expect(leaderboardPdf.rowCount).toBe(3);
    expect(Buffer.from(leaderboardPdf.bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(Buffer.from(leaderboardPdf.bytes).toString("latin1")).not.toContain(
      HIDDEN_INPUT,
    );

    const labCsv = await exportAdminReport(
      {
        type: "leaderboard",
        format: "csv",
        scope: "LAB",
        scopeId: world.lab.id,
        period: "WEEKLY",
      },
      context,
      "Audit Admin",
    );
    if (labCsv.format !== "csv") throw new Error("expected csv");
    expect(labCsv.filename).toMatch(
      /^leaderboard-lab-.*-weekly-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    expect(labCsv.rowCount).toBe(2);
    expect(labCsv.csv).toContain("RP-1001");
    expect(labCsv.csv).toContain("RP-1002");
    expect(labCsv.csv).not.toContain("RP-1003");

    const departmentCsv = await exportAdminReport(
      {
        type: "department-performance",
        format: "csv",
        scope: "COLLEGE",
        period: "ALL_TIME",
      },
      context,
    );
    if (departmentCsv.format !== "csv") throw new Error("expected csv");
    expect(departmentCsv.filename).toMatch(
      /^department-performance-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    expect(departmentCsv.rowCount).toBe(2);
    expect(departmentCsv.csv.charCodeAt(0)).toBe(0xfeff);
    expect(departmentCsv.csv).toContain("Department Code,Department,Students");
    expect(departmentCsv.csv).toContain("CSE");
    expect(departmentCsv.csv).toContain("ECE");
    expect(departmentCsv.csv).not.toContain(HIDDEN_INPUT);

    const labPerformanceCsv = await exportAdminReport(
      {
        type: "lab-performance",
        format: "csv",
        scope: "COLLEGE",
        period: "ALL_TIME",
      },
      context,
    );
    if (labPerformanceCsv.format !== "csv") throw new Error("expected csv");
    expect(labPerformanceCsv.rowCount).toBe(2);
    expect(labPerformanceCsv.csv.charCodeAt(0)).toBe(0xfeff);
    expect(labPerformanceCsv.csv).toContain("Lab Code,Lab,Status");
    expect(labPerformanceCsv.csv).toContain("LAB-A");
    expect(labPerformanceCsv.csv).toContain("LAB-B");

    const summaryCsv = await exportAdminReport(
      {
        type: "analytics-summary",
        format: "csv",
        scope: "COLLEGE",
        period: "ALL_TIME",
      },
      context,
    );
    if (summaryCsv.format !== "csv") throw new Error("expected csv");
    expect(summaryCsv.rowCount).toBe(18);
    expect(summaryCsv.csv.charCodeAt(0)).toBe(0xfeff);
    expect(summaryCsv.csv).toContain("Category,Metric,Value");
    expect(summaryCsv.csv).toContain("Students total");
    expect(summaryCsv.csv).toContain("Weekly submissions (");
    expect(summaryCsv.csv).toContain("Monthly submissions (");
    expect(summaryCsv.csv).not.toContain(HIDDEN_INPUT);

    const analyticsPdf = await exportAdminReport(
      {
        type: "analytics-summary",
        format: "pdf",
        scope: "COLLEGE",
        period: "ALL_TIME",
      },
      context,
      "Audit Admin",
    );
    if (analyticsPdf.format !== "pdf") throw new Error("expected pdf");
    expect(analyticsPdf.filename).toMatch(/^analytics-summary-.*\.pdf$/);
    expect(Buffer.from(analyticsPdf.bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(analyticsPdf.rowCount).toBe(18);

    const audits = await prisma.auditLog.findMany({
      where: { action: "ADMIN_REPORT_EXPORTED" },
      orderBy: { createdAt: "asc" },
    });
    expect(audits).toHaveLength(7);
    expect(audits.every((row) => row.actorId === world.admin.user.id)).toBe(true);
    expect(audits.map((row) => row.metadata)).toEqual([
      expect.objectContaining({
        type: "leaderboard",
        format: "csv",
        scope: "COLLEGE",
        period: "ALL_TIME",
        rowCount: 3,
      }),
      expect.objectContaining({
        type: "leaderboard",
        format: "pdf",
        scope: "COLLEGE",
        period: "ALL_TIME",
        rowCount: 3,
      }),
      expect.objectContaining({
        type: "leaderboard",
        format: "csv",
        scope: "LAB",
        scopeId: world.lab.id,
        period: "WEEKLY",
        rowCount: 2,
      }),
      expect.objectContaining({ type: "department-performance", format: "csv", rowCount: 2 }),
      expect.objectContaining({ type: "lab-performance", format: "csv", rowCount: 2 }),
      expect.objectContaining({ type: "analytics-summary", format: "csv", rowCount: 18 }),
      expect.objectContaining({ type: "analytics-summary", format: "pdf", rowCount: 18 }),
    ]);

    await expectAppError(
      exportAdminReport(
        {
          type: "leaderboard",
          format: "csv",
          scope: "LAB",
          scopeId: "11111111-1111-4111-8111-111111111111",
          period: "ALL_TIME",
        },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    expect(
      await prisma.auditLog.count({ where: { action: "ADMIN_REPORT_EXPORTED" } }),
    ).toBe(7);
  });

  it("exports teacher lab-scoped reports and rejects cross-lab assignments with 404", async () => {
    const world = await setupReportsWorld();
    const context = teachingContext(world.teacher.user.id, "TEACHER");

    const leaderboardCsv = await exportTeacherReport(
      world.teacher.user.id,
      { type: "leaderboard", format: "csv", period: "ALL_TIME" },
      context,
      "Primary Teacher",
    );
    expect(leaderboardCsv.format).toBe("csv");
    if (leaderboardCsv.format !== "csv") throw new Error("expected csv");
    expect(leaderboardCsv.filename).toMatch(
      /^leaderboard-lab-lab-a-all_time-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    expect(leaderboardCsv.rowCount).toBe(2);
    expect(leaderboardCsv.csv.charCodeAt(0)).toBe(0xfeff);
    expect(leaderboardCsv.csv).toContain("RP-1001");
    expect(leaderboardCsv.csv).toContain(NEUTRALIZED_NAME);
    expect(leaderboardCsv.csv).toContain("RP-1002");
    expect(leaderboardCsv.csv).not.toContain("RP-1003");
    expect(leaderboardCsv.csv).not.toContain(HIDDEN_INPUT);

    const leaderboardPdf = await exportTeacherReport(
      world.teacher.user.id,
      { type: "leaderboard", format: "pdf", period: "WEEKLY" },
      context,
      "Primary Teacher",
    );
    if (leaderboardPdf.format !== "pdf") throw new Error("expected pdf");
    expect(leaderboardPdf.filename).toMatch(
      /^leaderboard-lab-lab-a-weekly-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    expect(Buffer.from(leaderboardPdf.bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(leaderboardPdf.rowCount).toBe(2);

    const performanceCsv = await exportTeacherReport(
      world.teacher.user.id,
      { type: "lab-performance", format: "csv", period: "ALL_TIME" },
      context,
    );
    if (performanceCsv.format !== "csv") throw new Error("expected csv");
    expect(performanceCsv.filename).toMatch(
      /^lab-performance-lab-a-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    expect(performanceCsv.csv.charCodeAt(0)).toBe(0xfeff);
    expect(performanceCsv.csv).toContain(
      "Assignment,Status,Deadline,Total Points,Assigned Students",
    );
    expect(performanceCsv.csv).toContain("Report Assignment Alpha");
    expect(performanceCsv.csv).not.toContain("Report Assignment Beta");
    expect(performanceCsv.csv).not.toContain(HIDDEN_INPUT);

    const performancePdf = await exportTeacherReport(
      world.teacher.user.id,
      { type: "lab-performance", format: "pdf", period: "ALL_TIME" },
      context,
    );
    if (performancePdf.format !== "pdf") throw new Error("expected pdf");
    expect(performancePdf.filename).toMatch(
      /^lab-performance-lab-a-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    expect(Buffer.from(performancePdf.bytes.slice(0, 5)).toString()).toBe("%PDF-");

    const resultsCsv = await exportTeacherReport(
      world.teacher.user.id,
      {
        type: "assignment-results",
        assignmentId: world.assignmentA.id,
        format: "csv",
        period: "ALL_TIME",
      },
      context,
    );
    if (resultsCsv.format !== "csv") throw new Error("expected csv");
    expect(resultsCsv.filename).toMatch(
      /^assignment-results-report-assignment-alpha-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    expect(resultsCsv.rowCount).toBe(2);
    expect(resultsCsv.csv.charCodeAt(0)).toBe(0xfeff);
    expect(resultsCsv.csv).toContain("Student ID,Roll Number,Student Name");
    expect(resultsCsv.csv).toContain("RP-1001");
    expect(resultsCsv.csv).toContain(NEUTRALIZED_NAME);
    expect(resultsCsv.csv).toContain("Good work on loops.");
    expect(resultsCsv.csv).not.toContain(HIDDEN_INPUT);
    expect(resultsCsv.csv).not.toContain("RP-1003");

    const resultsPdf = await exportTeacherReport(
      world.teacher.user.id,
      {
        type: "assignment-results",
        assignmentId: world.assignmentA.id,
        format: "pdf",
        period: "ALL_TIME",
      },
      context,
    );
    if (resultsPdf.format !== "pdf") throw new Error("expected pdf");
    expect(resultsPdf.filename).toMatch(
      /^assignment-results-report-assignment-alpha-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    expect(Buffer.from(resultsPdf.bytes.slice(0, 5)).toString()).toBe("%PDF-");
    expect(resultsPdf.rowCount).toBe(2);

    const leaderboardAudits = await prisma.auditLog.findMany({
      where: { action: "TEACHER_REPORT_EXPORTED" },
      orderBy: { createdAt: "asc" },
    });
    expect(leaderboardAudits).toHaveLength(2);
    expect(leaderboardAudits.map((row) => row.metadata)).toEqual([
      expect.objectContaining({
        type: "leaderboard",
        format: "csv",
        scope: "LAB",
        scopeId: world.lab.id,
        labCode: "LAB-A",
        period: "ALL_TIME",
        rowCount: 2,
      }),
      expect.objectContaining({
        type: "leaderboard",
        format: "pdf",
        scopeId: world.lab.id,
        period: "WEEKLY",
        rowCount: 2,
      }),
    ]);
    expect(leaderboardAudits.every((row) => row.entityId === world.lab.id)).toBe(
      true,
    );

    const performanceAudits = await prisma.auditLog.findMany({
      where: { action: "LAB_PERFORMANCE_EXPORTED" },
      orderBy: { createdAt: "asc" },
    });
    expect(performanceAudits).toHaveLength(2);
    expect(performanceAudits.map((row) => row.metadata)).toEqual([
      expect.objectContaining({ format: "csv", labId: world.lab.id }),
      expect.objectContaining({ format: "pdf", labId: world.lab.id }),
    ]);
    expect(
      performanceAudits.every((row) => row.entityId === world.lab.id),
    ).toBe(true);

    const resultAudits = await prisma.auditLog.findMany({
      where: { action: "ASSIGNMENT_RESULTS_EXPORTED" },
      orderBy: { createdAt: "asc" },
    });
    expect(resultAudits).toHaveLength(2);
    expect(resultAudits.map((row) => row.metadata)).toEqual([
      expect.objectContaining({
        format: "csv",
        assignmentId: world.assignmentA.id,
        labId: world.lab.id,
        rowCount: 2,
      }),
      expect.objectContaining({
        format: "pdf",
        assignmentId: world.assignmentA.id,
        labId: world.lab.id,
        rowCount: 2,
      }),
    ]);
    expect(
      resultAudits.every((row) => row.entityId === world.assignmentA.id),
    ).toBe(true);

    await expectAppError(
      exportTeacherReport(
        world.teacher.user.id,
        {
          type: "assignment-results",
          assignmentId: world.assignmentB.id,
          format: "csv",
          period: "ALL_TIME",
        },
        context,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    expect(
      await prisma.auditLog.count({ where: { action: "ASSIGNMENT_RESULTS_EXPORTED" } }),
    ).toBe(2);

    const secondTeacherCsv = await exportTeacherReport(
      world.secondTeacher.user.id,
      { type: "leaderboard", format: "csv", period: "ALL_TIME" },
      teachingContext(world.secondTeacher.user.id, "TEACHER"),
    );
    if (secondTeacherCsv.format !== "csv") throw new Error("expected csv");
    expect(secondTeacherCsv.filename).toMatch(/^leaderboard-lab-lab-b-/);
    expect(secondTeacherCsv.rowCount).toBe(1);
    expect(secondTeacherCsv.csv).toContain("RP-1003");
    expect(secondTeacherCsv.csv).not.toContain("RP-1001");

    await expectAppError(
      exportTeacherReport(
        world.teacherWithoutLab.user.id,
        { type: "leaderboard", format: "csv", period: "ALL_TIME" },
        teachingContext(world.teacherWithoutLab.user.id, "TEACHER"),
      ),
      { statusCode: 403, code: "NO_ACTIVE_LAB" },
    );
    await expectAppError(
      exportTeacherReport(
        world.teacherWithoutLab.user.id,
        {
          type: "assignment-results",
          assignmentId: world.assignmentA.id,
          format: "csv",
          period: "ALL_TIME",
        },
        teachingContext(world.teacherWithoutLab.user.id, "TEACHER"),
      ),
      { statusCode: 403, code: "NO_ACTIVE_LAB" },
    );
  });
});
