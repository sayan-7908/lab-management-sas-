import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db/prisma";
import { createMemoryRateLimiter } from "@/server/rate-limit";
import {
  recalculateAssignmentGradeForStudent,
} from "@/server/services/grading/engine";
import {
  adjustTeacherGradeMarks,
  finalizeTeacherGrade,
  getTeacherGradebook,
  recalculateTeacherGrade,
  updateTeacherGradeFeedback,
} from "@/server/services/grading/grades";
import {
  getTeacherSubmissionDetail,
  getTeacherSubmissionFilterOptions,
  listTeacherSubmissions,
} from "@/server/services/grading/teacher-submissions";
import {
  getStudentAssignmentEvaluation,
  getStudentGradeDetail,
  getStudentGradeSummaries,
  listStudentGrades,
} from "@/server/services/grading/student-grades";
import { getTeacherAnalytics } from "@/server/services/grading/analytics";
import { exportTeacherAnalytics } from "@/server/services/grading/exports";
import { createAssignmentFixture, createProblemFixture } from "../helpers/teaching";
import { resetDatabase } from "../helpers/db";
import { createSubmission, setupGradingWorld } from "../helpers/grading";
import { expectAppError, teachingContext } from "../helpers/teaching";

function decodePdf(bytes: Uint8Array): string {
  return new TextDecoder("latin1").decode(bytes);
}

describe("teacher submission review and privacy", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("redacts hidden tests and output while exposing permitted results and attempts", async () => {
    const world = await setupGradingWorld();
    const visibleCase = world.problemOne.testCases.find((test) => !test.isHidden)!;
    const hiddenCase = world.problemOne.testCases.find((test) => test.isHidden)!;

    const accepted = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2026-12-20T10:00:00.000Z"),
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
          executionTimeMs: 12,
          memoryKb: 1024,
          stdout: "VISIBLE-STDOUT-OK",
          stderr: null,
        },
        {
          submissionId: accepted.id,
          testCaseId: hiddenCase.id,
          order: 2,
          verdict: "ACCEPTED",
          isHiddenSnapshot: true,
          executionTimeMs: 30,
          memoryKb: 4096,
          stdout: "HIDDEN-SECRET-STDOUT",
          stderr: "HIDDEN-SECRET-STDERR",
        },
      ],
    });
    const wrong = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      status: "WRONG_ANSWER",
      submittedAt: new Date("2026-12-21T10:00:00.000Z"),
      sourceCode: "print('wrong')",
    });
    const runOnly = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: null,
      labId: world.lab.id,
      isRunOnly: true,
      customInput: "CUSTOM-RUN-INPUT",
      stdout: "RUN-VISIBLE-STDOUT",
      stderr: "RUN-VISIBLE-STDERR",
      submittedAt: new Date("2026-12-21T11:00:00.000Z"),
      sourceCode: "print('run')",
    });
    await prisma.submissionResult.create({
      data: {
        submissionId: runOnly.id,
        testCaseId: null,
        order: 1,
        verdict: "ACCEPTED",
        isHiddenSnapshot: false,
        stdout: "RUN-VISIBLE-STDOUT",
      },
    });

    const review = await getTeacherSubmissionDetail(
      world.teacher.user.id,
      accepted.id,
    );
    expect(review.submission).toMatchObject({
      id: accepted.id,
      status: "ACCEPTED",
      sourceCode: "print('accepted')",
      isRunOnly: false,
      customInput: null,
      stdout: null,
      stderr: null,
      isLate: false,
      student: {
        id: world.studentA.student.id,
        studentId: "STU-5001",
        name: "Aarav Mehta",
      },
      assignment: {
        id: world.assignment.id,
        title: "Grading Assignment",
        labId: world.lab.id,
      },
      question: { id: world.questionOne.id, order: 1, points: 20 },
      latestAcceptedSubmissionId: accepted.id,
      isLatestAccepted: true,
    });
    expect(review.submission.attempts).toHaveLength(2);
    expect(review.submission.attempts.map((entry) => entry.id)).toEqual([
      wrong.id,
      accepted.id,
    ]);
    expect(review.comparison).toBeNull();

    const hiddenResult = review.submission.results.find(
      (entry) => entry.order === 2,
    );
    expect(hiddenResult).toEqual({
      id: expect.any(String),
      order: 2,
      verdict: "ACCEPTED",
      isHidden: true,
      executionTimeMs: 30,
      memoryKb: 4096,
    });
    const visibleResult = review.submission.results.find(
      (entry) => entry.order === 1,
    );
    expect(visibleResult).toMatchObject({
      order: 1,
      verdict: "ACCEPTED",
      isHidden: false,
      input: "visible-one\n",
      expectedOutput: "out-one\n",
      stdout: "VISIBLE-STDOUT-OK",
    });
    const reviewJson = JSON.stringify(review);
    expect(reviewJson).not.toContain("hidden-one");
    expect(reviewJson).not.toContain("hidden-out-one");
    expect(reviewJson).not.toContain("HIDDEN-SECRET-STDOUT");
    expect(reviewJson).not.toContain("HIDDEN-SECRET-STDERR");
    expect(reviewJson).not.toContain("TOP-LEVEL-GRADED-STDOUT");
    expect(reviewJson).not.toContain("isHiddenSnapshot");
    expect(reviewJson).not.toContain("expectedOutput\":\"hidden");

    const wrongReview = await getTeacherSubmissionDetail(
      world.teacher.user.id,
      wrong.id,
      { compareId: accepted.id },
    );
    expect(wrongReview.submission).toMatchObject({
      id: wrong.id,
      status: "WRONG_ANSWER",
      latestAcceptedSubmissionId: accepted.id,
      isLatestAccepted: false,
    });
    expect(wrongReview.comparison).toMatchObject({
      id: accepted.id,
      status: "ACCEPTED",
    });

    const runReview = await getTeacherSubmissionDetail(
      world.teacher.user.id,
      runOnly.id,
    );
    expect(runReview.submission).toMatchObject({
      isRunOnly: true,
      customInput: "CUSTOM-RUN-INPUT",
      stdout: "RUN-VISIBLE-STDOUT",
      stderr: "RUN-VISIBLE-STDERR",
      assignment: null,
    });

    // Comparing another student's submission collapses to 404.
    const otherStudentSubmission = await createSubmission({
      studentId: world.studentB.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
    });
    await expectAppError(
      getTeacherSubmissionDetail(world.teacher.user.id, accepted.id, {
        compareId: otherStudentSubmission.id,
      }),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    // Another lab's submission is invisible and cannot be used for comparison.
    const otherProblem = await createProblemFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Problem",
      slug: `other-lab-problem-${Math.random().toString(36).slice(2, 8)}`,
      status: "PUBLISHED",
      visibility: "LAB",
    });
    const otherAssignment = await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Other Lab Assignment",
      status: "PUBLISHED",
      questions: [{ problemId: otherProblem.id, points: 10 }],
    });
    const otherLabSubmission = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: otherProblem.id,
      assignmentQuestionId: otherAssignment.questions[0]!.id,
      labId: world.secondLab.id,
    });
    await expectAppError(
      getTeacherSubmissionDetail(world.teacher.user.id, otherLabSubmission.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      getTeacherSubmissionDetail(world.teacher.user.id, accepted.id, {
        compareId: otherLabSubmission.id,
      }),
      { statusCode: 404, code: "NOT_FOUND" },
    );
  });

  it("filters, searches, sorts, paginates, and scopes submissions to the teacher's lab", async () => {
    const world = await setupGradingWorld();
    const accepted = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      status: "ACCEPTED",
      submittedAt: new Date("2026-12-20T08:00:00.000Z"),
    });
    const wrong = await createSubmission({
      studentId: world.studentB.student.id,
      problemId: world.problemTwo.id,
      assignmentQuestionId: world.questionTwo.id,
      labId: world.lab.id,
      status: "WRONG_ANSWER",
      submittedAt: new Date("2026-12-20T12:30:00.000Z"),
    });
    const runOnly = await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: null,
      labId: world.lab.id,
      isRunOnly: true,
      status: "ACCEPTED",
      submittedAt: new Date("2026-12-21T09:00:00.000Z"),
    });
    const otherProblem = await createProblemFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Second Lab Problem",
      slug: `second-lab-problem-${Math.random().toString(36).slice(2, 8)}`,
      status: "PUBLISHED",
      visibility: "LAB",
    });
    const otherAssignment = await createAssignmentFixture({
      labId: world.secondLab.id,
      createdById: world.secondTeacher.user.id,
      title: "Second Lab Assignment",
      status: "PUBLISHED",
      questions: [{ problemId: otherProblem.id, points: 10 }],
    });
    await createSubmission({
      studentId: world.studentA.student.id,
      problemId: otherProblem.id,
      assignmentQuestionId: otherAssignment.questions[0]!.id,
      labId: world.secondLab.id,
    });

    const baseQuery = {
      page: 1,
      pageSize: 20,
      kind: "submissions" as const,
      sort: "submittedAt" as const,
      order: "desc" as const,
    };
    const all = await listTeacherSubmissions(world.teacher.user.id, baseQuery);
    expect(all.meta.total).toBe(2);
    expect(all.items.map((entry) => entry.id)).toEqual([wrong.id, accepted.id]);
    expect(all.items[0]).toMatchObject({
      id: wrong.id,
      status: "WRONG_ANSWER",
      isLate: false,
      student: { name: "Bhavna Rao", batch: { code: "2026-CSE-A" } },
      assignment: { id: world.assignment.id },
      problem: { title: "Grade Problem Two" },
    });

    const runs = await listTeacherSubmissions(world.teacher.user.id, {
      ...baseQuery,
      kind: "runs",
    });
    expect(runs.items.map((entry) => entry.id)).toEqual([runOnly.id]);
    const everything = await listTeacherSubmissions(world.teacher.user.id, {
      ...baseQuery,
      kind: "all",
    });
    expect(everything.meta.total).toBe(3);

    const byAssignment = await listTeacherSubmissions(world.teacher.user.id, {
      ...baseQuery,
      assignmentId: world.assignment.id,
      studentId: world.studentA.student.id,
      batchId: world.batch.id,
      status: "ACCEPTED",
      from: "2026-12-20",
      to: "2026-12-20",
      sort: "problem",
      order: "asc",
    });
    expect(byAssignment.items.map((entry) => entry.id)).toEqual([accepted.id]);

    const search = await listTeacherSubmissions(world.teacher.user.id, {
      ...baseQuery,
      q: "Bhavna",
    });
    expect(search.items.map((entry) => entry.id)).toEqual([wrong.id]);

    const pageOne = await listTeacherSubmissions(world.teacher.user.id, {
      ...baseQuery,
      pageSize: 1,
      sort: "status",
      order: "asc",
    });
    expect(pageOne.items).toHaveLength(1);
    expect(pageOne.meta).toMatchObject({
      page: 1,
      pageSize: 1,
      total: 2,
      totalPages: 2,
    });
    const pageTwo = await listTeacherSubmissions(world.teacher.user.id, {
      ...baseQuery,
      pageSize: 1,
      page: 2,
      sort: "status",
      order: "asc",
    });
    expect(pageTwo.items).toHaveLength(1);
    expect(pageTwo.items[0]?.id).not.toBe(pageOne.items[0]?.id);

    // Filters targeting resources from another lab collapse to 404.
    await expectAppError(
      listTeacherSubmissions(world.teacher.user.id, {
        ...baseQuery,
        assignmentId: otherAssignment.id,
      }),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      listTeacherSubmissions(world.teacher.user.id, {
        ...baseQuery,
        batchId: "00000000-0000-4000-8000-000000000000",
      }),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const options = await getTeacherSubmissionFilterOptions(
      world.teacher.user.id,
    );
    expect(options.lab.id).toBe(world.lab.id);
    expect(options.assignments.map((entry) => entry.id)).toContain(
      world.assignment.id,
    );
    expect(options.assignments.map((entry) => entry.id)).not.toContain(
      otherAssignment.id,
    );
    expect(options.batches.map((entry) => entry.id)).toContain(world.batch.id);
    expect(options.students).toHaveLength(2);

    const otherLabList = await listTeacherSubmissions(
      world.secondTeacher.user.id,
      { ...baseQuery, kind: "all" },
    );
    expect(otherLabList.meta.total).toBe(1);
    expect(otherLabList.items[0]?.problem.id).toBe(otherProblem.id);
  });

  it("builds a lab-scoped gradebook including not-submitted students", async () => {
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
    const teacherContext = teachingContext(world.teacher.user.id, "TEACHER");
    await adjustTeacherGradeMarks(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      {
        scope: "ASSIGNMENT",
        newScore: 18,
        reason: "Manual gradebook adjustment",
      },
      teacherContext,
      { rateLimiter: createMemoryRateLimiter() },
    );

    const gradebook = await getTeacherGradebook(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      assignmentId: world.assignment.id,
      sort: "student",
      order: "asc",
    });
    expect(gradebook.lab.id).toBe(world.lab.id);
    expect(gradebook.assignment).toMatchObject({
      id: world.assignment.id,
      totalPoints: 30,
      questionCount: 2,
    });
    expect(gradebook.items).toHaveLength(2);
    const [first, second] = gradebook.items;
    expect(first).toMatchObject({
      studentId: world.studentA.student.id,
      studentCode: "STU-5001",
      studentName: "Aarav Mehta",
      status: "NEEDS_REVIEW",
      autoScore: 20,
      finalScore: 18,
      totalPoints: 30,
      adjusted: true,
      submittedCount: 1,
      acceptedCount: 1,
    });
    expect(second).toMatchObject({
      studentId: world.studentB.student.id,
      studentName: "Bhavna Rao",
      status: "NOT_SUBMITTED",
      gradeId: null,
      autoScore: null,
      finalScore: null,
      submittedCount: 0,
      acceptedCount: 0,
      adjusted: false,
    });

    const notSubmitted = await getTeacherGradebook(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      assignmentId: world.assignment.id,
      status: "NOT_SUBMITTED",
      sort: "student",
      order: "asc",
    });
    expect(notSubmitted.items.map((entry) => entry.studentId)).toEqual([
      world.studentB.student.id,
    ]);
    const search = await getTeacherGradebook(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      assignmentId: world.assignment.id,
      q: "aarav",
      sort: "finalScore",
      order: "desc",
    });
    expect(search.items).toHaveLength(1);

    // An assignment with no batch rows targets the whole lab.
    await prisma.assignmentBatch.deleteMany({
      where: { assignmentId: world.assignment.id },
    });
    const wholeLab = await getTeacherGradebook(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      assignmentId: world.assignment.id,
      sort: "student",
      order: "asc",
    });
    expect(wholeLab.items).toHaveLength(2);
    const wholeLabRecalculated = await recalculateTeacherGrade(
      world.teacher.user.id,
      world.studentB.student.id,
      world.assignment.id,
      teacherContext,
      { rateLimiter: createMemoryRateLimiter() },
    );
    expect(wholeLabRecalculated.student.id).toBe(world.studentB.student.id);

    const noAssignment = await getTeacherGradebook(world.teacher.user.id, {
      page: 1,
      pageSize: 20,
      assignmentId: "00000000-0000-4000-8000-000000000000",
      sort: "student",
      order: "asc",
    }).catch((error: unknown) => error);
    expect(noAssignment).toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("withholds student marks and draft feedback until finalization and reveals only own records", async () => {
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
      problemId: world.problemTwo.id,
      assignmentQuestionId: world.questionTwo.id,
      labId: world.lab.id,
      status: "WRONG_ANSWER",
      submittedAt: new Date("2027-01-10T10:05:00.000Z"),
    });
    await createSubmission({
      studentId: world.studentB.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:06:00.000Z"),
    });
    for (const student of [world.studentA, world.studentB]) {
      await recalculateAssignmentGradeForStudent(
        world.assignment.id,
        student.student.id,
      );
    }
    const teacherContext = teachingContext(world.teacher.user.id, "TEACHER");
    const deps = { rateLimiter: createMemoryRateLimiter() };

    await adjustTeacherGradeMarks(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      {
        scope: "QUESTION",
        assignmentQuestionId: world.questionOne.id,
        newScore: 18,
        reason: "INTERNAL-ADJUSTMENT-REASON",
      },
      teacherContext,
      deps,
    );
    await updateTeacherGradeFeedback(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      {
        feedback: "DRAFT-REMARK-NOT-VISIBLE",
        questionFeedback: [
          {
            assignmentQuestionId: world.questionOne.id,
            feedback: "Question feedback before finalization",
          },
        ],
      },
      teacherContext,
      deps,
    );

    const beforeList = await listStudentGrades(world.studentA.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(beforeList.student.id).toBe(world.studentA.student.id);
    expect(beforeList.items).toHaveLength(1);
    expect(beforeList.items[0]).toMatchObject({
      assignmentId: world.assignment.id,
      status: "NEEDS_REVIEW",
      marksVisible: false,
      finalScore: null,
      autoScore: null,
      percentage: null,
      feedback: null,
      gradingMethod: null,
    });
    const beforeDetail = await getStudentGradeDetail(
      world.studentA.user.id,
      world.assignment.id,
    );
    expect(beforeDetail.grade).toMatchObject({
      status: "NEEDS_REVIEW",
      marksVisible: false,
      finalScore: null,
      autoScore: null,
      feedback: null,
      history: [],
      gradingMethod: null,
    });
    expect(beforeDetail.grade.questions.every((entry) => entry.autoScore === null && entry.finalScore === null && entry.feedback === null)).toBe(true);
    const beforeJson = JSON.stringify(beforeDetail);
    expect(beforeJson).not.toContain("DRAFT-REMARK-NOT-VISIBLE");
    expect(beforeJson).not.toContain("INTERNAL-ADJUSTMENT-REASON");
    expect(beforeJson).not.toContain("Question feedback before finalization");

    const finalized = await finalizeTeacherGrade(
      world.teacher.user.id,
      world.studentA.student.id,
      world.assignment.id,
      { feedback: "Well done, Aarav" },
      teacherContext,
      { ...deps, now: () => new Date("2026-12-23T12:00:00.000Z") },
    );
    expect(finalized.grade.status).toBe("REVIEWED");

    const afterList = await listStudentGrades(world.studentA.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(afterList.items[0]).toMatchObject({
      marksVisible: true,
      status: "REVIEWED",
      finalScore: 18,
      autoScore: 20,
      totalPoints: 30,
      percentage: 60,
      feedback: "Well done, Aarav",
      gradingMethod: "MANUAL",
    });
    expect(afterList.items[0]?.finalScore).not.toBeNull();
    expect(afterList.items).toHaveLength(1);
    expect(JSON.stringify(afterList)).not.toContain(world.studentB.student.id);

    const afterDetail = await getStudentGradeDetail(
      world.studentA.user.id,
      world.assignment.id,
    );
    expect(afterDetail.student.id).toBe(world.studentA.student.id);
    expect(afterDetail.grade).toMatchObject({
      marksVisible: true,
      finalScore: 18,
      autoScore: 20,
      feedback: "Well done, Aarav",
      gradingMethod: "MANUAL",
      isLate: false,
      gradedByName: "Primary Teacher",
    });
    expect(afterDetail.grade.history).toEqual([
      {
        type: "AUTO",
        score: 20,
        at: new Date("2026-12-23T12:00:00.000Z"),
      },
      expect.objectContaining({
        type: "MANUAL",
        score: 18,
        previousScore: 20,
      }),
    ]);
    expect(afterDetail.questions[0]).toMatchObject({
      autoScore: 20,
      finalScore: 18,
      feedback: "Question feedback before finalization",
      adjusted: true,
      attempts: 1,
      acceptedAttempts: 1,
    });
    expect(afterDetail.questions[1]).toMatchObject({
      autoScore: 0,
      finalScore: 0,
      adjusted: false,
      attempts: 1,
      acceptedAttempts: 0,
    });
    const afterJson = JSON.stringify(afterDetail);
    expect(afterJson).not.toContain("INTERNAL-ADJUSTMENT-REASON");
    expect(afterJson).not.toContain("DRAFT-REMARK-NOT-VISIBLE");
    expect(afterJson).not.toContain(world.teacher.user.email);
    expect(afterJson).not.toContain(world.studentB.student.id);
    expect(afterJson).not.toContain("Bhavna Rao");
    expect(afterJson).not.toContain("adjustedById");
    expect(afterJson).not.toContain("gradedById");

    // Student B sees only their own grade, still hidden until finalized.
    const bList = await listStudentGrades(world.studentB.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(bList.items).toHaveLength(1);
    expect(bList.items[0]).toMatchObject({
      marksVisible: false,
      status: "AUTO_GRADED",
      finalScore: null,
      feedback: null,
    });
    const bDetail = await getStudentGradeDetail(
      world.studentB.user.id,
      world.assignment.id,
    );
    expect(bDetail.student.id).toBe(world.studentB.student.id);
    expect(JSON.stringify(bDetail)).not.toContain(world.studentA.student.id);
    expect(JSON.stringify(bDetail)).not.toContain("Aarav Mehta");

    // Draft assignments and untargeted assignments are hidden, even when a
    // grade row exists or is queried directly.
    const draft = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Draft Graded Assignment",
      status: "DRAFT",
      questions: [{ problemId: world.problemOne.id, points: 15 }],
    });
    await prisma.assignmentGrade.create({
      data: {
        assignmentId: draft.id,
        studentId: world.studentA.student.id,
        status: "PENDING",
        finalScore: 15,
        autoScore: 15,
        feedback: "Draft feedback must stay private",
      },
    });
    const draftList = await listStudentGrades(world.studentA.user.id, {
      page: 1,
      pageSize: 20,
    });
    expect(draftList.items.some((entry) => entry.assignmentId === draft.id)).toBe(false);
    await expectAppError(
      getStudentGradeDetail(world.studentA.user.id, draft.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const otherBatch = await prisma.batch.create({
      data: {
        code: "2026-CSE-B",
        name: "CSE Batch B",
        departmentId: world.department.id,
        admissionYear: 2026,
        entrySessionId: world.session.id,
      },
    });
    const untargeted = await createAssignmentFixture({
      labId: world.lab.id,
      createdById: world.teacher.user.id,
      title: "Untargeted Assignment",
      status: "PUBLISHED",
      batchIds: [otherBatch.id],
      questions: [{ problemId: world.problemOne.id, points: 15 }],
    });
    await prisma.assignmentGrade.create({
      data: {
        assignmentId: untargeted.id,
        studentId: world.studentA.student.id,
        status: "PENDING",
        finalScore: 15,
        autoScore: 15,
      },
    });
    await expectAppError(
      getStudentGradeDetail(world.studentA.user.id, untargeted.id),
      { statusCode: 404, code: "NOT_FOUND" },
    );

    const summaries = await getStudentGradeSummaries(world.studentA.student.id);
    expect(summaries.get(world.assignment.id)).toMatchObject({
      status: "REVIEWED",
      marksVisible: true,
      finalScore: 18,
      totalPoints: 30,
      feedback: "Well done, Aarav",
    });
    expect(summaries.get(draft.id)?.marksVisible).toBe(false);
    const embedded = await getStudentAssignmentEvaluation(
      world.studentA.student.id,
      {
        id: world.assignment.id,
        title: world.assignment.title,
        dueAt: world.assignment.dueAt,
        lab: {
          id: world.lab.id,
          code: world.lab.code,
          name: world.lab.name,
        },
        course: null,
        questions: [
          {
            id: world.questionOne.id,
            order: 1,
            points: 20,
            problem: {
              id: world.problemOne.id,
              slug: world.problemOne.slug,
              title: world.problemOne.title,
            },
          },
          {
            id: world.questionTwo.id,
            order: 2,
            points: 10,
            problem: {
              id: world.problemTwo.id,
              slug: world.problemTwo.slug,
              title: world.problemTwo.title,
            },
          },
        ],
      },
    );
    expect(embedded).toMatchObject({
      marksVisible: true,
      finalScore: 18,
      feedback: "Well done, Aarav",
    });
  });
});

describe("teacher analytics and exports", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function seedAnalyticsWorld() {
    const world = await setupGradingWorld({ points: [20, 10] });
    await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:00:00.000Z"),
    });
    await createSubmission({
      studentId: world.studentA.student.id,
      problemId: world.problemTwo.id,
      assignmentQuestionId: world.questionTwo.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:05:00.000Z"),
    });
    await createSubmission({
      studentId: world.studentB.student.id,
      problemId: world.problemOne.id,
      assignmentQuestionId: world.questionOne.id,
      labId: world.lab.id,
      submittedAt: new Date("2027-01-10T10:10:00.000Z"),
    });
    await createSubmission({
      studentId: world.studentB.student.id,
      problemId: world.problemTwo.id,
      assignmentQuestionId: world.questionTwo.id,
      labId: world.lab.id,
      status: "WRONG_ANSWER",
      submittedAt: new Date("2027-01-10T10:15:00.000Z"),
    });
    await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentA.student.id,
    );
    await recalculateAssignmentGradeForStudent(
      world.assignment.id,
      world.studentB.student.id,
    );
    return world;
  }

  it("computes DB-backed lab, assignment, batch, and question analytics", async () => {
    const world = await seedAnalyticsWorld();
    const analytics = await getTeacherAnalytics(world.teacher.user.id);

    expect(analytics.lab.id).toBe(world.lab.id);
    expect(analytics.summary).toMatchObject({
      activeStudents: 2,
      assignedStudentAssignments: 2,
      completedStudents: 1,
      completionRate: 50,
      submissionCount: 4,
      acceptedSubmissionCount: 3,
      acceptedRate: 75,
      gradedStudents: 2,
      averagePercentage: 83.4,
      pendingEvaluation: 0,
    });
    expect(analytics.assignments).toHaveLength(1);
    const row = analytics.assignments[0]!;
    expect(row).toMatchObject({
      id: world.assignment.id,
      title: "Grading Assignment",
      totalPoints: 30,
      questionCount: 2,
      assignedStudents: 2,
      submissionCount: 4,
      acceptedSubmissionCount: 3,
      acceptedRate: 75,
      completedStudents: 1,
      completionRate: 50,
      gradedStudents: 2,
      averageMarks: 25,
      highestMarks: 30,
      lowestMarks: 20,
      averagePercentage: 83.4,
    });
    expect(row.batches).toHaveLength(1);
    expect(row.batches[0]).toMatchObject({
      batch: { id: world.batch.id, code: "2026-CSE-A" },
      assignedStudents: 2,
      submittedStudents: 2,
      completedStudents: 1,
      completionRate: 50,
      gradedStudents: 2,
      averageMarks: 25,
      highestMarks: 30,
      lowestMarks: 20,
      averagePercentage: 83.4,
    });
    expect(row.questions).toHaveLength(2);
    expect(row.questions[0]).toMatchObject({
      assignmentQuestionId: world.questionOne.id,
      points: 20,
      submissionCount: 2,
      acceptedSubmissionCount: 2,
      acceptedRate: 100,
      acceptedStudentCount: 2,
      creditedStudentCount: 2,
      gradedStudents: 2,
      averageAutoScore: 20,
      averageFinalScore: 20,
    });
    expect(row.questions[1]).toMatchObject({
      assignmentQuestionId: world.questionTwo.id,
      points: 10,
      submissionCount: 2,
      acceptedSubmissionCount: 1,
      acceptedRate: 50,
      acceptedStudentCount: 1,
      creditedStudentCount: 1,
      gradedStudents: 2,
      averageAutoScore: 5,
      averageFinalScore: 5,
    });

    // A teacher with a lab but no assignments sees truthful zero values.
    const empty = await getTeacherAnalytics(world.secondTeacher.user.id);
    expect(empty.lab.id).toBe(world.secondLab.id);
    expect(empty.summary).toMatchObject({
      activeStudents: 0,
      assignedStudentAssignments: 0,
      completedStudents: 0,
      completionRate: 0,
      submissionCount: 0,
      acceptedSubmissionCount: 0,
      acceptedRate: 0,
      gradedStudents: 0,
      averagePercentage: null,
      pendingEvaluation: 0,
    });
    expect(empty.assignments).toHaveLength(0);

    // Assignment selection is lab-scoped.
    const selected = await getTeacherAnalytics(world.teacher.user.id, {
      assignmentId: world.assignment.id,
    });
    expect(selected.selectedAssignmentId).toBe(world.assignment.id);
    await expectAppError(
      getTeacherAnalytics(world.teacher.user.id, {
        assignmentId: "00000000-0000-4000-8000-000000000000",
      }),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    await expectAppError(
      getTeacherAnalytics(world.secondTeacher.user.id, {
        assignmentId: world.assignment.id,
      }),
      { statusCode: 404, code: "NOT_FOUND" },
    );
  });

  it("tracks pending evaluation and never exposes another lab in exports", async () => {
    const world = await seedAnalyticsWorld();
    const teacherContext = teachingContext(world.teacher.user.id, "TEACHER");
    const deps = { rateLimiter: createMemoryRateLimiter() };
    await adjustTeacherGradeMarks(
      world.teacher.user.id,
      world.studentB.student.id,
      world.assignment.id,
      {
        scope: "ASSIGNMENT",
        newScore: 22,
        reason: "Reviewed partial work",
      },
      teacherContext,
      deps,
    );
    const analytics = await getTeacherAnalytics(world.teacher.user.id);
    expect(analytics.summary.pendingEvaluation).toBe(1);

    const csvResult = await exportTeacherAnalytics(
      world.teacher.user.id,
      {
        type: "assignment-results",
        assignmentId: world.assignment.id,
        format: "csv",
      },
      teacherContext,
    );
    expect(csvResult.format).toBe("csv");
    if (csvResult.format !== "csv") throw new Error("expected csv");
    expect(csvResult.filename).toMatch(/^assignment-results-grading-assignment-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(csvResult.rowCount).toBe(2);
    expect(csvResult.csv).toContain("Student ID,Roll Number,Student Name");
    expect(csvResult.csv).toContain("STU-5001");
    expect(csvResult.csv).toContain("Aarav Mehta");
    expect(csvResult.csv).toContain("STU-5002");
    expect(csvResult.csv).toContain("NEEDS_REVIEW");
    expect(csvResult.csv).not.toContain("hidden-one");
    expect(csvResult.csv).not.toContain("hidden-out-one");
    const csvAudit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "ASSIGNMENT_RESULTS_EXPORTED" },
    });
    expect(csvAudit).toMatchObject({
      entityType: "Assignment",
      entityId: world.assignment.id,
      actorId: world.teacher.user.id,
    });
    expect(csvAudit.metadata).toMatchObject({
      format: "csv",
      assignmentId: world.assignment.id,
      labId: world.lab.id,
      rowCount: 2,
    });

    const pdfResult = await exportTeacherAnalytics(
      world.teacher.user.id,
      {
        type: "assignment-results",
        assignmentId: world.assignment.id,
        format: "pdf",
      },
      teacherContext,
    );
    expect(pdfResult.format).toBe("pdf");
    if (pdfResult.format !== "pdf") throw new Error("expected pdf");
    expect(pdfResult.filename).toMatch(/\.pdf$/);
    const pdfText = decodePdf(pdfResult.bytes);
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText).toContain("Assignment Results: Grading Assignment");
    expect(pdfText).toContain("Alpha Lab");
    expect(pdfText).toContain("Aarav Mehta");
    await expect(
      prisma.auditLog.count({
        where: { action: "ASSIGNMENT_RESULTS_EXPORTED", entityId: world.assignment.id },
      }),
    ).resolves.toBe(2);

    const labCsv = await exportTeacherAnalytics(
      world.teacher.user.id,
      { type: "lab-performance", format: "csv" },
      teacherContext,
    );
    expect(labCsv.format).toBe("csv");
    if (labCsv.format !== "csv") throw new Error("expected csv");
    expect(labCsv.filename).toMatch(/^lab-performance-lab-a-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(labCsv.rowCount).toBe(1);
    expect(labCsv.csv).toContain("Assignment,Status,Deadline");
    expect(labCsv.csv).toContain("Grading Assignment");
    expect(labCsv.csv).toContain("50");
    expect(labCsv.csv).toContain("86.7");
    expect(labCsv.csv).toContain("Grading Assignment,PUBLISHED,2027-01-15T18:00:00.000Z,30,2,4,3,75,1,50,2,26,30,22,86.7");
    const labPdf = await exportTeacherAnalytics(
      world.teacher.user.id,
      { type: "lab-performance", format: "pdf" },
      teacherContext,
    );
    expect(labPdf.format).toBe("pdf");
    if (labPdf.format !== "pdf") throw new Error("expected pdf");
    const labPdfText = decodePdf(labPdf.bytes);
    expect(labPdfText).toContain("Lab Performance: Alpha Lab");
    expect(labPdfText).toContain("Assignment performance");
    expect(labPdfText).toContain("Grading Assignment");
    const labAudits = await prisma.auditLog.findMany({
      where: { action: "LAB_PERFORMANCE_EXPORTED" },
    });
    expect(labAudits).toHaveLength(2);
    expect(labAudits.every((entry) => entry.entityId === world.lab.id)).toBe(true);

    await expectAppError(
      exportTeacherAnalytics(
        world.secondTeacher.user.id,
        {
          type: "assignment-results",
          assignmentId: world.assignment.id,
          format: "csv",
        },
        teachingContext(world.secondTeacher.user.id, "TEACHER"),
      ),
      { statusCode: 404, code: "NOT_FOUND" },
    );
    // Exporting an empty lab remains truthful and is not fabricated.
    const emptyExport = await exportTeacherAnalytics(
      world.secondTeacher.user.id,
      { type: "lab-performance", format: "csv" },
      teachingContext(world.secondTeacher.user.id, "TEACHER"),
    );
    expect(emptyExport.format).toBe("csv");
    if (emptyExport.format === "csv") {
      expect(emptyExport.rowCount).toBe(0);
      expect(emptyExport.csv.trim().split("\n")).toHaveLength(1);
    }
  });
});
