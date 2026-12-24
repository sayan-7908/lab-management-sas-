import type { GradeStatus, Prisma } from "@prisma/client";
import {
  computeQuestionAutoScore,
  isLateSubmission,
} from "@/lib/grading";
import { NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { markLeaderboardDirty } from "@/server/services/leaderboards";

export interface RecalculateGradeOptions {
  now?: Date;
  /**
   * Only an audited super-admin operation may set this. It allows a finalized
   * REVIEWED grade to be recalculated while preserving its finalized status.
   */
  allowFinalizedOverride?: boolean;
}

export interface RecalculateGradeResult {
  gradeId: string;
  status: GradeStatus;
  autoScore: number;
  finalScore: number;
  skippedFinalized: boolean;
  changed: boolean;
}

export interface QuestionRecalculationSnapshot {
  assignmentQuestionId: string;
  autoScore: number;
  finalScore: number;
  acceptedSubmissionId: string | null;
  isLate: boolean;
}

/**
 * Serializes grade recalculation for one assignment/student pair inside the
 * current transaction. This prevents duplicate or interleaved grade rows when
 * two submissions for the same student finish judging at the same time.
 */
async function lockGradeKey(
  tx: Prisma.TransactionClient,
  assignmentId: string,
  studentId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${assignmentId}), hashtext(${studentId}))`;
}

/**
 * Recomputes one student's grade for an assignment inside the provided
 * transaction. Automatic credit prefers the earliest on-time accepted
 * submission per question, falling back to the earliest late accepted
 * submission when applicable. Manual adjustments are append-only and their
 * latest value is preserved on non-finalized grades. Finalized grades are
 * skipped unless an audited super-admin override explicitly allows it.
 */
export async function recalculateAssignmentGradeTx(
  tx: Prisma.TransactionClient,
  assignmentId: string,
  studentId: string,
  options: RecalculateGradeOptions = {},
): Promise<RecalculateGradeResult> {
  await lockGradeKey(tx, assignmentId, studentId);
  const now = options.now ?? new Date();

  const assignment = await tx.assignment.findUnique({
    where: { id: assignmentId },
    select: {
      id: true,
      labId: true,
      dueAt: true,
      allowLateSubmission: true,
      latePenaltyPercent: true,
      questions: {
        orderBy: { order: "asc" },
        select: { id: true, points: true, order: true },
      },
    },
  });
  if (!assignment) throw new NotFoundError("Assignment not found.");

  const existing = await tx.assignmentGrade.findUnique({
    where: {
      assignmentId_studentId: { assignmentId, studentId },
    },
    include: {
      adjustments: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
      },
      questionGrades: {
        include: {
          adjustments: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 1,
          },
        },
      },
    },
  });

  if (existing?.status === "REVIEWED" && !options.allowFinalizedOverride) {
    return {
      gradeId: existing.id,
      status: existing.status,
      autoScore: existing.autoScore,
      finalScore: existing.finalScore,
      skippedFinalized: true,
      changed: false,
    };
  }

  const questionIds = assignment.questions.map((question) => question.id);
  const submissions =
    questionIds.length > 0
      ? await tx.submission.findMany({
          where: {
            studentId,
            isRunOnly: false,
            assignmentQuestionId: { in: questionIds },
          },
          orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            assignmentQuestionId: true,
            submittedAt: true,
            status: true,
          },
        })
      : [];

  const grade =
    existing ??
    (await tx.assignmentGrade.create({
      data: {
        assignmentId,
        studentId,
        status: "PENDING",
      },
      include: {
        adjustments: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
        },
        questionGrades: {
          include: {
            adjustments: {
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: 1,
            },
          },
        },
      },
    }));

  const existingQuestionById = new Map(
    grade.questionGrades.map((questionGrade) => [
      questionGrade.assignmentQuestionId,
      questionGrade,
    ]),
  );

  const snapshots: QuestionRecalculationSnapshot[] = [];
  for (const question of assignment.questions) {
    const accepted = submissions.filter(
      (submission) =>
        submission.assignmentQuestionId === question.id &&
        submission.status === "ACCEPTED",
    );
    const onTime = accepted.find(
      (submission) =>
        !isLateSubmission(submission.submittedAt, assignment.dueAt),
    );
    const late = accepted.find((submission) =>
      isLateSubmission(submission.submittedAt, assignment.dueAt),
    );
    const chosen = onTime ?? late ?? null;
    const auto = computeQuestionAutoScore({
      points: question.points,
      accepted: chosen !== null,
      submittedAt: chosen?.submittedAt ?? null,
      dueAt: assignment.dueAt,
      allowLateSubmission: assignment.allowLateSubmission,
      latePenaltyPercent: assignment.latePenaltyPercent,
    });
    const acceptedSubmissionId = auto.credited ? (chosen?.id ?? null) : null;
    const existingQuestion = existingQuestionById.get(question.id);
    const latestAdjustment = existingQuestion?.adjustments[0] ?? null;
    const finalScore = latestAdjustment
      ? latestAdjustment.newScore
      : auto.score;

    await tx.questionGrade.upsert({
      where: {
        assignmentGradeId_assignmentQuestionId: {
          assignmentGradeId: grade.id,
          assignmentQuestionId: question.id,
        },
      },
      create: {
        assignmentGradeId: grade.id,
        assignmentQuestionId: question.id,
        autoScore: auto.score,
        finalScore,
        acceptedSubmissionId,
        evaluatedAt: now,
      },
      update: {
        autoScore: auto.score,
        finalScore,
        acceptedSubmissionId,
        evaluatedAt: now,
      },
    });

    snapshots.push({
      assignmentQuestionId: question.id,
      autoScore: auto.score,
      finalScore,
      acceptedSubmissionId,
      isLate: chosen
        ? isLateSubmission(chosen.submittedAt, assignment.dueAt)
        : false,
    });
  }

  const autoScore = snapshots.reduce((sum, entry) => sum + entry.autoScore, 0);
  const questionFinalSum = snapshots.reduce(
    (sum, entry) => sum + entry.finalScore,
    0,
  );
  const latestAssignmentAdjustment = grade.adjustments[0] ?? null;
  const finalScore = latestAssignmentAdjustment
    ? latestAssignmentAdjustment.newScore
    : questionFinalSum;
  const isLate = snapshots.some((entry) => entry.isLate);

  let status: GradeStatus;
  if (grade.status === "REVIEWED") {
    status = "REVIEWED";
  } else if (grade.status === "NEEDS_REVIEW") {
    status = "NEEDS_REVIEW";
  } else {
    status = submissions.length > 0 ? "AUTO_GRADED" : "PENDING";
  }

  const changed =
    grade.autoScore !== autoScore ||
    grade.finalScore !== finalScore ||
    grade.status !== status ||
    grade.isLate !== isLate;

  if (changed) {
    await tx.assignmentGrade.update({
      where: { id: grade.id },
      data: { autoScore, finalScore, status, isLate },
    });
  }

  return {
    gradeId: grade.id,
    status,
    autoScore,
    finalScore,
    skippedFinalized: false,
    changed,
  };
}

/**
 * Recalculates every student grade affected by an assignment change or all
 * assignment-linked submissions. Finalized grades are preserved.
 */
export async function recalculateAssignmentGradesForAssignmentTx(
  tx: Prisma.TransactionClient,
  assignmentId: string,
  options: RecalculateGradeOptions = {},
): Promise<RecalculateGradeResult[]> {
  const [gradeRows, submissionRows] = await Promise.all([
    tx.assignmentGrade.findMany({
      where: { assignmentId },
      select: { studentId: true },
    }),
    tx.submission.findMany({
      where: {
        isRunOnly: false,
        assignmentQuestion: { assignmentId },
      },
      select: { studentId: true },
    }),
  ]);
  const studentIds = [
    ...new Set([
      ...gradeRows.map((row) => row.studentId),
      ...submissionRows.map((row) => row.studentId),
    ]),
  ].sort();
  const results: RecalculateGradeResult[] = [];
  for (const studentId of studentIds) {
    results.push(
      await recalculateAssignmentGradeTx(tx, assignmentId, studentId, options),
    );
  }
  return results;
}

/** Standalone transaction convenience used by services and tests. */
export async function recalculateAssignmentGradeForStudent(
  assignmentId: string,
  studentId: string,
  options: RecalculateGradeOptions = {},
): Promise<RecalculateGradeResult> {
  const result = await prisma.$transaction((tx) =>
    recalculateAssignmentGradeTx(tx, assignmentId, studentId, options),
  );
  await markLeaderboardDirty();
  return result;
}
