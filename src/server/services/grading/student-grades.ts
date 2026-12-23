import type { GradeStatus, Prisma } from "@prisma/client";
import { gradePercentage } from "@/lib/grading";
import type { StudentGradeListQuery } from "@/lib/validations/grading";
import { NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { pageMeta } from "@/server/services/admin/shared";
import {
  isAssignmentTargetedToStudent,
  listTargetedPublishedAssignments,
  resolveStudentAccess,
} from "@/server/services/student/access";

const studentEvaluationSelect = {
  id: true,
  status: true,
  autoScore: true,
  finalScore: true,
  feedback: true,
  isLate: true,
  finalizedAt: true,
  updatedAt: true,
  gradedBy: { select: { name: true } },
  adjustments: {
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    select: { id: true, createdAt: true, previousScore: true, newScore: true },
  },
  questionGrades: {
    select: {
      assignmentQuestionId: true,
      autoScore: true,
      finalScore: true,
      feedback: true,
      evaluatedAt: true,
      acceptedSubmissionId: true,
      adjustments: {
        orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
        select: {
          id: true,
          createdAt: true,
          previousScore: true,
          newScore: true,
        },
      },
    },
  },
} satisfies Prisma.AssignmentGradeSelect;

type StudentEvaluationRecord = Prisma.AssignmentGradeGetPayload<{
  select: typeof studentEvaluationSelect;
}>;

export interface StudentEvaluationAssignmentContext {
  id: string;
  title: string;
  dueAt: Date;
  lab: { id: string; code: string; name: string };
  course: { id: string; code: string; name: string } | null;
  questions: Array<{
    id: string;
    order: number;
    points: number;
    problem: { id: string; slug: string; title: string };
  }>;
}

/**
 * Student-facing projection. Marks, per-question scores, and all feedback are
 * withheld until the grade is finalized (REVIEWED). Internal adjustment
 * reasons and actors are never exposed to students.
 */
export function mapStudentGrade(
  record: StudentEvaluationRecord,
  context: {
    assignment: StudentEvaluationAssignmentContext;
  },
) {
  const totalPoints = context.assignment.questions.reduce(
    (sum, question) => sum + question.points,
    0,
  );
  const marksVisible = record.status === "REVIEWED";
  const questionById = new Map(
    record.questionGrades.map((entry) => [entry.assignmentQuestionId, entry]),
  );
  return {
    id: record.id,
    assignmentId: context.assignment.id,
    assignmentTitle: context.assignment.title,
    dueAt: context.assignment.dueAt,
    lab: context.assignment.lab,
    course: context.assignment.course,
    status: record.status,
    marksVisible,
    totalPoints,
    finalScore: marksVisible ? record.finalScore : null,
    autoScore: marksVisible ? record.autoScore : null,
    percentage: marksVisible
      ? gradePercentage(record.finalScore, totalPoints)
      : null,
    isLate: marksVisible ? record.isLate : false,
    feedback: marksVisible ? record.feedback : null,
    gradedByName: marksVisible ? (record.gradedBy?.name ?? null) : null,
    finalizedAt: marksVisible ? record.finalizedAt : null,
    updatedAt: record.updatedAt,
    gradingMethod:
      marksVisible && (record.finalScore !== record.autoScore || record.adjustments.length > 0)
        ? ("MANUAL" as const)
        : marksVisible
          ? ("AUTO" as const)
          : null,
    history: marksVisible
      ? [
          {
            type: "AUTO" as const,
            score: record.autoScore,
            at: record.finalizedAt ?? record.updatedAt,
          },
          ...[
            ...record.adjustments.map((adjustment) => ({
              adjustment,
              scope: "ASSIGNMENT" as const,
            })),
            ...record.questionGrades.flatMap((questionGrade) =>
              questionGrade.adjustments.map((adjustment) => ({
                adjustment,
                scope: "QUESTION" as const,
              })),
            ),
          ]
            .sort((left, right) => {
              const byTime =
                left.adjustment.createdAt.getTime() -
                right.adjustment.createdAt.getTime();
              return byTime !== 0
                ? byTime
                : left.adjustment.id.localeCompare(right.adjustment.id);
            })
            .map(({ adjustment }) => ({
              type: "MANUAL" as const,
              score: adjustment.newScore,
              previousScore: adjustment.previousScore,
              at: adjustment.createdAt,
            })),
        ]
      : [],
    questions: context.assignment.questions.map((question) => {
      const entry = questionById.get(question.id) ?? null;
      return {
        assignmentQuestionId: question.id,
        order: question.order,
        points: question.points,
        problem: question.problem,
        autoScore: marksVisible ? (entry?.autoScore ?? 0) : null,
        finalScore: marksVisible ? (entry?.finalScore ?? 0) : null,
        feedback: marksVisible ? (entry?.feedback ?? null) : null,
        adjusted: marksVisible
          ? entry
            ? entry.finalScore !== entry.autoScore ||
              entry.adjustments.length > 0
            : false
          : false,
      };
    }),
  };
}

const assignmentEvaluationContextSelect = {
  id: true,
  labId: true,
  title: true,
  dueAt: true,
  startAt: true,
  status: true,
  lab: { select: { id: true, code: true, name: true } },
  course: { select: { id: true, code: true, name: true } },
  batches: { select: { batchId: true } },
  questions: {
    orderBy: { order: "asc" as const },
    select: {
      id: true,
      order: true,
      points: true,
      problem: { select: { id: true, slug: true, title: true } },
    },
  },
} satisfies Prisma.AssignmentSelect;

/** Loads one student's own evaluation for an already-authorized assignment. */
export async function getStudentAssignmentEvaluation(
  studentId: string,
  assignment: StudentEvaluationAssignmentContext,
) {
  const grade = await prisma.assignmentGrade.findUnique({
    where: {
      assignmentId_studentId: {
        assignmentId: assignment.id,
        studentId,
      },
    },
    select: studentEvaluationSelect,
  });
  return grade ? mapStudentGrade(grade, { assignment }) : null;
}

export async function getStudentGradeDetail(userId: string, assignmentId: string) {
  const access = await resolveStudentAccess(userId);
  const assignment = await prisma.assignment.findUnique({
    where: { id: assignmentId },
    select: assignmentEvaluationContextSelect,
  });
  if (
    !assignment ||
    assignment.status !== "PUBLISHED" ||
    !isAssignmentTargetedToStudent(assignment, access.enrollments)
  ) {
    throw new NotFoundError("Assignment not found.");
  }
  const grade = await prisma.assignmentGrade.findFirst({
    where: {
      assignmentId: assignment.id,
      studentId: access.student.id,
    },
    select: studentEvaluationSelect,
  });
  if (!grade) {
    throw new NotFoundError("Grade not found.");
  }
  const questionIds = assignment.questions.map((question) => question.id);
  const attempts =
    questionIds.length > 0
      ? await prisma.submission.findMany({
          where: {
            studentId: access.student.id,
            isRunOnly: false,
            assignmentQuestionId: { in: questionIds },
          },
          select: {
            assignmentQuestionId: true,
            status: true,
            submittedAt: true,
          },
        })
      : [];
  const attemptsByQuestion = new Map<string, typeof attempts>();
  for (const attempt of attempts) {
    if (!attempt.assignmentQuestionId) continue;
    const list = attemptsByQuestion.get(attempt.assignmentQuestionId) ?? [];
    list.push(attempt);
    attemptsByQuestion.set(attempt.assignmentQuestionId, list);
  }
  const mapped = mapStudentGrade(grade, { assignment });
  return {
    student: access.student,
    grade: mapped,
    questions: mapped.questions.map((question) => {
      const questionAttempts =
        attemptsByQuestion.get(question.assignmentQuestionId) ?? [];
      return {
        ...question,
        attempts: questionAttempts.length,
        acceptedAttempts: questionAttempts.filter(
          (attempt) => attempt.status === "ACCEPTED",
        ).length,
      };
    }),
  };
}

export async function listStudentGrades(
  userId: string,
  query: StudentGradeListQuery,
) {
  const access = await resolveStudentAccess(userId);
  const targeted = await listTargetedPublishedAssignments(access);
  const targetedIds = targeted.map((assignment) => assignment.id);
  const where: Prisma.AssignmentGradeWhereInput = {
    studentId: access.student.id,
    assignmentId: { in: targetedIds },
  };
  const [rows, total] =
    targetedIds.length === 0
      ? [[], 0]
      : await Promise.all([
          prisma.assignmentGrade.findMany({
            where,
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
            skip: (query.page - 1) * query.pageSize,
            take: query.pageSize,
            select: {
              ...studentEvaluationSelect,
              assignment: { select: assignmentEvaluationContextSelect },
            },
          }),
          prisma.assignmentGrade.count({ where }),
        ]);

  // A student's own grades only, limited to published assignments targeted to
  // the student's active lab enrollments. No other student identifiers are
  // selected.
  const items = rows.map((row) => {
    const mapped = mapStudentGrade(row, { assignment: row.assignment });
    return {
      id: mapped.id,
      assignmentId: mapped.assignmentId,
      assignmentTitle: mapped.assignmentTitle,
      dueAt: mapped.dueAt,
      lab: mapped.lab,
      course: mapped.course,
      status: mapped.status,
      marksVisible: mapped.marksVisible,
      totalPoints: mapped.totalPoints,
      finalScore: mapped.finalScore,
      autoScore: mapped.autoScore,
      percentage: mapped.percentage,
      feedback: mapped.feedback,
      finalizedAt: mapped.finalizedAt,
      gradingMethod: mapped.gradingMethod,
    };
  });
  return {
    student: access.student,
    items,
    meta: pageMeta(query.page, query.pageSize, total),
  };
}

/** Grade status summary for a student's own dashboard/assignments list. */
export async function getStudentGradeSummaries(studentId: string) {
  const rows = await prisma.assignmentGrade.findMany({
    where: { studentId },
    select: {
      assignmentId: true,
      status: true,
      finalScore: true,
      feedback: true,
      finalizedAt: true,
      assignment: {
        select: {
          questions: { select: { points: true } },
        },
      },
    },
  });
  return new Map(
    rows.map((row) => [
      row.assignmentId,
      {
        status: row.status as GradeStatus,
        marksVisible: row.status === "REVIEWED",
        finalScore: row.status === "REVIEWED" ? row.finalScore : null,
        totalPoints: row.assignment.questions.reduce(
          (sum, question) => sum + question.points,
          0,
        ),
        feedback: row.status === "REVIEWED" ? row.feedback : null,
        finalizedAt: row.status === "REVIEWED" ? row.finalizedAt : null,
      },
    ]),
  );
}
