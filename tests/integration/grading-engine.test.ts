import type { Judge0ExecutionResult } from "@/server/judge0/client";
import type { Judge0Client } from "@/server/judge0/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db/prisma";
import { createMemoryRateLimiter } from "@/server/rate-limit";
import { processJudgeSubmission } from "@/worker/jobs/judge-submission";
import {
  recalculateAssignmentGradeForStudent,
  recalculateAssignmentGradeTx,
} from "@/server/services/grading/engine";
import {
  adjustAdminGradeMarks,
  adjustTeacherGradeMarks,
  finalizeAdminGrade,
  finalizeTeacherGrade,
  getTeacherGradebook,
  getTeacherGradeDetail,
  recalculateAdminGrade,
  recalculateTeacherGrade,
  updateAdminGradeFeedback,
  updateTeacherGradeFeedback,
} from "@/server/services/grading/grades";
import { getTeacherSubmissionDetail, listTeacherSubmissions } from "@/server/services/grading/teacher-submissions";
import { exportTeacherAnalytics } from "@/server/services/grading/exports";
import {
  removeAdminAssignmentQuestion,
  updateAdminAssignment,
  updateAdminAssignmentQuestion,
} from "@/server/services/teaching/assignments";
import { resetDatabase } from "../helpers/db";
import { createSubmission, setupGradingWorld } from "../helpers/grading";
import { expectAppError, teachingContext } from "../helpers/teaching";

function judgeResult(
  overrides: Partial<Judge0ExecutionResult> = {},
): Judge0ExecutionResult {
  return {
    token: "tok",
    statusId: 3,
    statusDescription: "Accepted",
    verdict: "ACCEPTED",
    stdout: "visible",
    stderr: null,
    compileOutput: null,
    executionTimeMs: 10,
    memoryKb: 1024,
    ...overrides,
  };
}

function fakeJudge(
  handler: (request: { order?: number }) => Judge0ExecutionResult,
): Judge0Client {
  return {
    execute: vi.fn(async (request: { order?: number }) =>
      handler(request),
    ) as unknown as Judge0Client["execute"],
  };
}

describe("grading engine and grade lifecycle", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("computes automatic credit across on-time, late, and late-disallowed submissions", async () => {
    const world = await setupGradingWorld({
      allowLateSubmission: true,
      latePenaltyPercent: 10,
      points: [20, 10],
    });
    const onTimeQ1 = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:00:00.000Z"),
    });
    const lateQ2 = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemTwo.id,
      assignmentQuestionId: world.questionTwo.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-16T10:00:00.000Z"),
    });
    // A later accepted retry must not replace the earliest accepted credit.
    await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-17T10:00:00.000Z"),
    });

    const first = await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentA.student.id,
    );
    expect(first).toMatchObject({
      status: "AUTO_GRADED",
      autoScore: 29,
      finalScore: 29,
      skippedFinalized: false,
      changed: true,
    });
    const grade = await prisma.assignmentGrade.findUniqueOrThrow({
      where: { id: first.gradeId },
      include: {
        questionGrades: { orderBy: { assignmentQuestionId: "asc" } },
      },
    });
    expect(grade).toMatchObject({
      autoScore: 29,
      finalScore: 29,
      status: "AUTO_GRADED",
      isLate: true,
      finalizedAt: null,
    });
    const questionOneGrade = grade.questionGrades.find(
      (entry) => entry.assignmentQuestionId === world.questionOne.id,
    );
    const questionTwoGrade = grade.questionGrades.find(
      (entry) => entry.assignmentQuestionId === world.questionTwo.id,
    );
    expect(questionOneGrade).toMatchObject({
      autoScore: 20,
      finalScore: 20,
      acceptedSubmissionId: onTimeQ1.id,
    });
    expect(questionTwoGrade).toMatchObject({
      autoScore: 9,
      finalScore: 9,
      acceptedSubmissionId: lateQ2.id,
    });

    // Disallowing late work removes credit while still flagging the lateness.
    await prisma.assignment.update({
      where: { id: world.assignment.id },
      data: { allowLateSubmission: false },
    });
    const disallowed = await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentA.student.id,
    );
    expect(disallowed).toMatchObject({
      autoScore: 20,
      finalScore: 20,
      status: "AUTO_GRADED",
      changed: true,
    });
    const disabledLateGrade = await prisma.questionGrade.findFirstOrThrow({
      where: {
        assignmentGradeId: first.gradeId,
        assignmentQuestionId: world.questionTwo.id,
      },
    });
    expect(disabledLateGrade).toMatchObject({
      autoScore: 0,
      finalScore: 0,
      acceptedSubmissionId: null,
    });

    // Non-accepted work never earns credit; only a credited accepted
    // submission counts as question completion.
    const wrong = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemTwo.id,
      assignmentQuestionId: world.questionTwo.id,
      labId: world.lab.id,
      status: "WRONG_ANSWER",
      submittedAt: new Date("2027-01-11T10:00:00.000Z"),
    });
    const afterWrong = await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentA.student.id,
    );
    expect(afterWrong).toMatchObject({ autoScore: 20, finalScore: 20 });
    expect(wrong.status).toBe("WRONG_ANSWER");
  });

  it("is idempotent under duplicate and concurrent recalculation", async () => {
    const world = await setupGradingWorld();
    await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:00:00.000Z"),
    });
    await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-11T10:00:00.000Z"),
    });

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        recalculateAssignmentGradeForStudent(
          world.assignment.id,
          world.studentA.student.id,
        ),
      ),
    );
    expect(new Set(results.map((entry) => entry.gradeId)).size).toBe(1);
    expect(results.every((entry) => entry.autoScore === 20)).toBe(true);
    expect(
      await prisma.assignmentGrade.count({
        where: {
          assignmentId: world.assignment.id,
          studentId: world.studentA.student.id,
        },
      }),
    ).toBe(1);
    expect(
      await prisma.questionGrade.count({
        where: { assignmentGrade: { assignmentId: world.assignment.id } },
      }),
    ).toBe(2);

    const again = await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentA.student.id,
    );
    expect(again).toMatchObject({
      autoScore: 20,
      finalScore: 20,
      status: "AUTO_GRADED",
      changed: false,
    });
  });

  it("recalculates inside the judge worker verdict transaction", async () => {
    const world = await setupGradingWorld();
    const submission = await prisma.submission.create({
      data: {
        studentId: world.studentA.student.id,
        problemId: world.problemOne.id,
        assignmentQuestionId: world.questionOne.id,
        labId: world.lab.id,
        language: "PYTHON",
        sourceCode: "print('ok')",
        status: "PENDING",
        submittedAt: new Date("2027-01-10T10:00:00.000Z"),
      },
    });
    const judge = fakeJudge((request) =>
      request.order === 1
        ? judgeResult({ stdout: "visible" })
        : judgeResult({ stdout: "HIDDEN-LATE-OUTPUT" }),
    );
    const completed = await processJudgeSubmission(submission.id, {
      judge0: judge,
      now: () => new Date("2027-01-10T10:05:00.000Z"),
    });
    expect(completed.status).toBe("ACCEPTED");
    const grade = await prisma.assignmentGrade.findUniqueOrThrow({
      where: {
        assignmentId_studentId: {
          assignmentId: world.assignment.id,
          studentId: world.studentA.student.id,
        },
      },
      include: { questionGrades: true },
    });
    expect(grade).toMatchObject({
      autoScore: 20,
      finalScore: 20,
      status: "AUTO_GRADED",
    });
    expect(
      grade.questionGrades.find(
        (entry) => entry.assignmentQuestionId === world.questionOne.id,
      )?.acceptedSubmissionId,
    ).toBe(submission.id);

    // A wrong answer on the second question produces an auto-graded zero
    // without touching the credited first question.
    const second = await prisma.submission.create({
      data: {
        studentId: world.studentA.student.id,
        problemId: world.problemTwo.id,
        assignmentQuestionId: world.questionTwo.id,
        labId: world.lab.id,
        language: "PYTHON",
        sourceCode: "print('wrong')",
        status: "PENDING",
        submittedAt: new Date("2027-01-10T11:00:00.000Z"),
      },
    });
    const wrongJudge = fakeJudge((request) =>
      request.order === 1
        ? judgeResult()
        : judgeResult({
            statusId: 4,
            statusDescription: "Wrong Answer",
            verdict: "WRONG_ANSWER",
            stdout: "wrong",
          }),
    );
    const wrongResult = await processJudgeSubmission(second.id, {
      judge0: wrongJudge,
      now: () => new Date("2027-01-10T11:05:00.000Z"),
    });
    expect(wrongResult.status).toBe("WRONG_ANSWER");
    const afterWrong = await prisma.assignmentGrade.findUniqueOrThrow({
      where: { id: grade.id },
      include: { questionGrades: true },
    });
    expect(afterWrong).toMatchObject({
      autoScore: 20,
      finalScore: 20,
      status: "AUTO_GRADED",
    });
    expect(
      afterWrong.questionGrades.find(
        (entry) => entry.assignmentQuestionId === world.questionTwo.id,
      ),
    ).toMatchObject({ autoScore: 0, acceptedSubmissionId: null });
    expect(
      await prisma.assignmentGrade.count({
        where: { assignmentId: world.assignment.id },
      }),
    ).toBe(1);
  });

  it("supports audited manual adjustments, feedback, finalization, and super-admin overrides", async () => {
    const world = await setupGradingWorld();
    await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:00:00.000Z"),
    });
    await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentA.student.id,
    );
    const teacherContext = teachingContext(
      world.teacher.user.id,
      "TEACHER",
    );
    const adminContext = teachingContext(world.admin.user.id, "SUPER_ADMIN");
    const limiter = createMemoryRateLimiter();
    const deps = { rateLimiter: limiter };
    const fixedNow = new Date("2026-12-23T12:00:00.000Z");

    const questionDetail = await adjustTeacherGradeMarks(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      {
        scope: "QUESTION",
        assignmentQuestionId: world.questionOne.id,
        newScore: 15,
        reason: "Partial credit for manual review",
      },
      teacherContext,
      deps,
    );
    expect(questionDetail.grade).toMatchObject({
      status: "NEEDS_REVIEW",
      autoScore: 20,
      finalScore: 15,
      adjusted: true,
    });
    expect(questionDetail.questions[0]).toMatchObject({
      autoScore: 20,
      finalScore: 15,
      adjusted: true,
    });
    const questionAdjustment = questionDetail.grade.adjustments[0];
    expect(questionAdjustment).toMatchObject({
      scope: "QUESTION",
      assignmentQuestionId: world.questionOne.id,
      previousScore: 20,
      newScore: 15,
      reason: "Partial credit for manual review",
      adjustedBy: { id: world.teacher.user.id },
    });
    const questionAudit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "GRADE_MARKS_ADJUSTED", entityId: questionDetail.gradeId! },
      orderBy: { createdAt: "desc" },
    });
    expect(questionAudit.actorId).toBe(world.teacher.user.id);
    expect(questionAudit.metadata).toMatchObject({
      scope: "QUESTION",
      previousMarks: 20,
      updatedMarks: 15,
      reason: "Partial credit for manual review",
      actorId: world.teacher.user.id,
      adjustedAt: expect.any(String),
    });

    // Recalculation preserves manual question adjustments and review state.
    const recalculated = await recalculateTeacherGrade(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      teacherContext,
      deps,
    );
    expect(recalculated.grade).toMatchObject({
      status: "NEEDS_REVIEW",
      autoScore: 20,
      finalScore: 15,
    });

    const assignmentAdjusted = await adjustTeacherGradeMarks(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      {
        scope: "ASSIGNMENT",
        newScore: 18,
        reason: "Bonus for attendance",
      },
      teacherContext,
      deps,
    );
    expect(assignmentAdjusted.grade).toMatchObject({
      status: "NEEDS_REVIEW",
      autoScore: 20,
      finalScore: 18,
    });
    expect(assignmentAdjusted.grade.adjustments).toHaveLength(2);
    const assignmentAdjustment = assignmentAdjusted.grade.adjustments.find(
      (entry) => entry.scope === "ASSIGNMENT",
    );
    expect(assignmentAdjustment).toMatchObject({
      previousScore: 15,
      newScore: 18,
      reason: "Bonus for attendance",
    });

    const feedbackUpdated = await updateTeacherGradeFeedback(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      {
        feedback: "Good effort overall.",
        questionFeedback: [
          {
            assignmentQuestionId: world.questionOne.id,
            feedback: "Review edge cases.",
          },
        ],
      },
      teacherContext,
      deps,
    );
    expect(feedbackUpdated.grade).toMatchObject({
      status: "NEEDS_REVIEW",
      feedback: "Good effort overall.",
    });
    expect(feedbackUpdated.questions[0]?.feedback).toBe("Review edge cases.");

    const finalized = await finalizeTeacherGrade(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      { feedback: "Final feedback recorded." },
      teacherContext,
      { ...deps, now: () => fixedNow },
    );
    expect(finalized.grade).toMatchObject({
      status: "REVIEWED",
      isFinalized: true,
      finalScore: 18,
      feedback: "Final feedback recorded.",
      gradedBy: { id: world.teacher.user.id },
      finalizedAt: fixedNow,
    });

    // Automatic recalculation never modifies a finalized grade.
    const skipped = await prisma.$transaction((tx) =>
      recalculateAssignmentGradeTx(tx, world.assignment.id, world.studentA.student.id),
    );
    expect(skipped).toMatchObject({
      status: "REVIEWED",
      skippedFinalized: true,
      changed: false,
      finalScore: 18,
    });

    // Teachers cannot change finalized marks, feedback, finalization, or recalc.
    await expectAppError(
      adjustTeacherGradeMarks(
        world.teacher.user.id,
        world.studentA.student.id,
        world.assignment.id,
        {
          scope: "ASSIGNMENT",
          newScore: 19,
          reason: "Late change attempt",
        },
        teacherContext,
        deps,
      ),
      { statusCode: 409, code: "GRADE_FINALIZED" },
    );
    await expectAppError(
      updateTeacherGradeFeedback(
        world.teacher.user.id,
        world.studentA.student.id,
        world.assignment.id,
        { feedback: "Trying to edit after finalization" },
        teacherContext,
        deps,
      ),
      { statusCode: 409, code: "GRADE_FINALIZED" },
    );
    await expectAppError(
      finalizeTeacherGrade(
        world.teacher.user.id,
        world.studentA.student.id,
        world.assignment.id,
        {},
        teacherContext,
        deps,
      ),
      { statusCode: 409, code: "GRADE_FINALIZED" },
    );
    await expectAppError(
      recalculateTeacherGrade(
        world.teacher.user.id,
        world.studentA.student.id,
        world.assignment.id,
        teacherContext,
        deps,
      ),
      { statusCode: 409, code: "GRADE_FINALIZED" },
    );

    // Out-of-range and invalid marks are rejected.
    await expectAppError(
      adjustAdminGradeMarks(
        world.studentA.student.id,
        world.assignment.id,
        {
          scope: "ASSIGNMENT",
          newScore: 31,
          reason: "Too many marks",
          overrideReason: "Testing bounds enforcement",
        },
        adminContext,
        deps,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    await expectAppError(
      adjustAdminGradeMarks(
        world.studentA.student.id,
        world.assignment.id,
        {
          scope: "QUESTION",
          assignmentQuestionId: world.questionOne.id,
          newScore: 21,
          reason: "Question overflow",
          overrideReason: "Testing question bounds",
        },
        adminContext,
        deps,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );
    await expectAppError(
      adjustAdminGradeMarks(
        world.studentA.student.id,
        world.assignment.id,
        {
          scope: "ASSIGNMENT",
          newScore: -1,
          reason: "Negative marks",
          overrideReason: "Testing negative bounds",
        },
        adminContext,
        deps,
      ),
      { statusCode: 422, code: "VALIDATION_ERROR" },
    );

    // Super admin overrides require a recorded reason.
    await expectAppError(
      adjustAdminGradeMarks(
        world.studentA.student.id,
        world.assignment.id,
        {
          scope: "ASSIGNMENT",
          newScore: 25,
          reason: "Panel moderation correction",
        },
        adminContext,
        deps,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const overrideAdjusted = await adjustAdminGradeMarks(
      world.studentA.student.id,
      world.assignment.id,
      {
        scope: "ASSIGNMENT",
        newScore: 25,
        reason: "Panel moderation correction",
        overrideReason: "Approved by exam committee",
      },
      adminContext,
      { ...deps, now: () => fixedNow },
    );
    expect(overrideAdjusted.grade).toMatchObject({
      status: "REVIEWED",
      isFinalized: true,
      finalScore: 25,
    });
    const overrideAudit = await prisma.auditLog.findFirstOrThrow({
      where: {
        action: "GRADE_OVERRIDE_MARKS_ADJUSTED",
        entityId: overrideAdjusted.gradeId!,
      },
    });
    expect(overrideAudit.actorId).toBe(world.admin.user.id);
    expect(overrideAudit.metadata).toMatchObject({
      scope: "ASSIGNMENT",
      previousMarks: 18,
      updatedMarks: 25,
      reason: "Panel moderation correction",
      overrideReason: "Approved by exam committee",
      actorId: world.admin.user.id,
      adjustedAt: fixedNow.toISOString(),
    });
    const adjustments = await prisma.marksAdjustment.findMany({
      where: {
        OR: [
          {
            assignmentGrade: {
              assignmentId: world.assignment.id,
              studentId: world.studentA.student.id,
            },
          },
          {
            questionGrade: {
              assignmentGrade: {
                assignmentId: world.assignment.id,
                studentId: world.studentA.student.id,
              },
            },
          },
        ],
      },
      orderBy: { createdAt: "asc" },
    });
    expect(adjustments).toHaveLength(3);
    expect(adjustments.at(-1)).toMatchObject({
      previousScore: 18,
      newScore: 25,
      reason: "Panel moderation correction",
      adjustedById: world.admin.user.id,
    });

    const overrideFeedback = await updateAdminGradeFeedback(
      world.studentA.student.id,
      world.assignment.id,
      {
        feedback: "Moderated feedback.",
        overrideReason: "Correcting feedback wording",
      },
      adminContext,
      deps,
    );
    expect(overrideFeedback.grade).toMatchObject({
      status: "REVIEWED",
      feedback: "Moderated feedback.",
    });
    expect(
      await prisma.auditLog.count({
        where: {
          action: "GRADE_OVERRIDE_FEEDBACK_UPDATED",
          entityId: overrideAdjusted.gradeId!,
        },
      }),
    ).toBe(1);

    await expectAppError(
      recalculateAdminGrade(
        world.studentA.student.id,
        world.assignment.id,
        null,
        adminContext,
        deps,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const overrideRecalculated = await recalculateAdminGrade(
      world.studentA.student.id,
      world.assignment.id,
      "Recalculating after committee moderation",
      adminContext,
      deps,
    );
    expect(overrideRecalculated.grade).toMatchObject({
      status: "REVIEWED",
      finalScore: 25,
    });
    expect(
      await prisma.auditLog.count({
        where: {
          action: "GRADE_OVERRIDE_RECALCULATED",
          entityId: overrideAdjusted.gradeId!,
        },
      }),
    ).toBe(1);

    await expectAppError(
      finalizeAdminGrade(
        world.studentA.student.id,
        world.assignment.id,
        {},
        adminContext,
        deps,
      ),
      { statusCode: 422, code: "OVERRIDE_REASON_REQUIRED" },
    );
    const overrideFinalized = await finalizeAdminGrade(
      world.studentA.student.id,
      world.assignment.id,
      { overrideReason: "Re-recording finalized feedback" },
      adminContext,
      deps,
    );
    expect(overrideFinalized.grade.status).toBe("REVIEWED");
    expect(
      await prisma.auditLog.count({
        where: {
          action: "GRADE_OVERRIDE_FINALIZATION_UPDATED",
          entityId: overrideAdjusted.gradeId!,
        },
      }),
    ).toBe(1);

    // Only a super admin context may call admin override services.
    await expectAppError(
      adjustAdminGradeMarks(
        world.studentA.student.id,
        world.assignment.id,
        {
          scope: "ASSIGNMENT",
          newScore: 20,
          reason: "Teacher tries admin operation",
          overrideReason: "Not allowed for teacher",
        },
        teacherContext,
        deps,
      ),
      { statusCode: 403, code: "OVERRIDE_FORBIDDEN" },
    );
    await expectAppError(
      adjustTeacherGradeMarks(
        world.teacher.user.id,
        world.studentA.student.id,
        world.assignment.id,
        {
          scope: "ASSIGNMENT",
          newScore: 20,
          reason: "Admin tries teacher operation",
        },
        adminContext,
        deps,
      ),
      { statusCode: 403, code: "FORBIDDEN" },
    );
  });

  it("consumes mutation rate limits and reports retry-after details", async () => {
    const world = await setupGradingWorld();
    const teacherContext = teachingContext(world.teacher.user.id, "TEACHER");
    const deps = {
      rateLimiter: createMemoryRateLimiter(),
      rateLimit: { limit: 1, windowSeconds: 60 },
    };
    await adjustTeacherGradeMarks(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      {
        scope: "ASSIGNMENT",
        newScore: 5,
        reason: "First allowed adjustment",
      },
      teacherContext,
      deps,
    );
    const error = await expectAppError(
      adjustTeacherGradeMarks(
        world.teacher.user.id,
        world.studentA.student.id,
        world.assignment.id,
        {
          scope: "ASSIGNMENT",
          newScore: 6,
          reason: "Second rate-limited adjustment",
        },
        teacherContext,
        deps,
      ),
      { statusCode: 429, code: "RATE_LIMITED" },
    );
    expect(
      (error.details as { retryAfterSeconds: number }).retryAfterSeconds,
    ).toBeGreaterThanOrEqual(1);
  });

  it("scopes teacher grading APIs to the active lab and denies cross-lab IDs", async () => {
    const world = await setupGradingWorld();
    const submission = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
    });
    await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentA.student.id,
    );

    const ownList = await listTeacherSubmissions(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      kind: "submissions",
      sort: "submittedAt",
      order: "desc",
    });
    expect(ownList.lab.id).toBe(world.lab.id);
    expect(ownList.items).toHaveLength(1);
    expect(ownList.items[0]?.id).toBe(submission.id);

    const otherList = await listTeacherSubmissions(world.secondTeacher.user.id, {
      page: 1,
      pageSize: 20,
      kind: "submissions",
      sort: "submittedAt",
      order: "desc",
    });
    expect(otherList.lab.id).toBe(world.secondLab.id);
    expect(otherList.items).toHaveLength(0);

    await expectAppError(
      getTeacherSubmissionDetail(world.secondTeacher.user.id, submission.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      listTeacherSubmissions(world.secondTeacher.user.id, {
        page: 1,
        pageSize: 20,
        kind: "submissions",
        assignmentId: world.assignment.id,
        sort: "submittedAt",
        order: "desc",
      }),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      getTeacherGradebook(world.secondTeacher.user.id, {
        page: 1,
        pageSize: 20,
        assignmentId: world.assignment.id,
        sort: "student",
        order: "asc",
      }),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      getTeacherGradeDetail(
        world.secondTeacher.user.id,
        world.studentA.student.id,
        world.assignment.id,
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      adjustTeacherGradeMarks(
        world.secondTeacher.user.id,
        world.studentA.student.id,
        world.assignment.id,
        {
          scope: "ASSIGNMENT",
          newScore: 5,
          reason: "Cross-lab adjustment attempt",
        },
        teachingContext(world.secondTeacher.user.id, "TEACHER"),
        { rateLimiter: createMemoryRateLimiter() },
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      exportTeacherAnalytics(
        world.secondTeacher.user.id,
        { type: "assignment-results", assignmentId: world.assignment.id, format: "csv" },
        teachingContext(world.secondTeacher.user.id, "TEACHER"),
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      listTeacherSubmissions(world.teacherWithoutLab.user.id, {
        page: 1,
        pageSize: 20,
        kind: "submissions",
        sort: "submittedAt",
        order: "desc",
      }),
      { statusCode: 403, code: "NO_ACTIVE_LAB" },
    );
  });

  it("recalculates on assignment policy and question point changes and protects graded questions", async () => {
    const world = await setupGradingWorld({
      allowLateSubmission: true,
      latePenaltyPercent: 0,
      points: [20, 10],
    });
    await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemTwo.id,
      assignmentQuestionId: world.questionTwo.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-02-01T10:00:00.000Z"),
    });
    const adminContext = teachingContext(world.admin.user.id, "SUPER_ADMIN");
    const initial = await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentA.student.id,
    );
    expect(initial).toMatchObject({
      status: "AUTO_GRADED",
      autoScore: 10,
      finalScore: 10,
    });

    const updated = await updateAdminAssignment(
      world.assignment.id,
      {
        latePenaltyPercent: 50,
        overrideReason: "Late policy corrected by committee",
      },
      adminContext,
    );
    expect(updated.latePenaltyPercent ?? 50).toBe(50);
    let grade = await prisma.assignmentGrade.findUniqueOrThrow({
      where: { id: initial.gradeId },
    });
    expect(grade).toMatchObject({
      autoScore: 5,
      finalScore: 5,
      status: "AUTO_GRADED",
      isLate: true,
    });
    const policyAudit = await prisma.auditLog.findFirstOrThrow({
      where: {
        action: "ASSIGNMENT_OVERRIDE_UPDATED",
        entityId: world.assignment.id,
      },
      orderBy: { createdAt: "desc" },
    });
    expect(policyAudit.metadata).toMatchObject({
      recalculatedGrades: 1,
      overrideReason: "Late policy corrected by committee",
    });

    await updateAdminAssignmentQuestion(
      world.assignment.id,
      world.questionTwo.id,
      {
        points: 20,
        overrideReason: "Points correction approved by committee",
      },
      adminContext,
    );
    grade = await prisma.assignmentGrade.findUniqueOrThrow({
      where: { id: initial.gradeId },
    });
    expect(grade).toMatchObject({
      autoScore: 10,
      finalScore: 10,
      status: "AUTO_GRADED",
    });
    const questionAudit = await prisma.auditLog.findFirstOrThrow({
      where: {
        action: "ASSIGNMENT_QUESTION_OVERRIDE_UPDATED",
        entityId: world.questionTwo.id,
      },
      orderBy: { createdAt: "desc" },
    });
    expect(questionAudit.metadata).toMatchObject({
      pointsBefore: 10,
      pointsAfter: 20,
      recalculatedGrades: 1,
    });

    const questionGradeCount = await prisma.questionGrade.count({
      where: { assignmentQuestionId: world.questionTwo.id },
    });
    expect(questionGradeCount).toBe(1);
    await expectAppError(
      removeAdminAssignmentQuestion(
        world.assignment.id,
        world.questionTwo.id,
        "Removing graded question should be rejected",
        adminContext,
      ),
      { statusCode: 409, code: "QUESTION_HAS_GRADES" },
    );

    const detail = await getTeacherGradeDetail(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
    );
    expect(detail.lab.id).toBe(world.lab.id);
    expect(detail.grade).toMatchObject({
      autoScore: 10,
      finalScore: 10,
      status: "AUTO_GRADED",
    });
  });
});
