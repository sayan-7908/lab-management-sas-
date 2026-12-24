import type { GradeStatus, Prisma, Role } from "@prisma/client";
import { gradePercentage } from "@/lib/grading";
import type {
  AdminGradeListQuery,
  GradebookQuery,
  GradeFeedbackUpdateInput,
  GradeFinalizeInput,
  MarksAdjustmentInput,
} from "@/lib/validations/grading";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { getRateLimiter, type RateLimiter } from "@/server/rate-limit";
import {
  pageMeta,
} from "@/server/services/admin/shared";
import { recalculateAssignmentGradeTx } from "@/server/services/grading/engine";
import { markLeaderboardDirty } from "@/server/services/leaderboards";
import {
  auditTeachingAction,
  isSuperAdmin,
  requireOverrideReason,
  requireTeacherLabScope,
  type TeachingDbClient,
  type TeachingServiceContext,
} from "@/server/services/teaching/shared";

export interface GradingDeps {
  rateLimiter?: RateLimiter;
  now?: () => Date;
  rateLimit?: { limit: number; windowSeconds: number };
}

const DEFAULT_MUTATION_RATE_LIMIT = { limit: 120, windowSeconds: 60 };

async function consumeGradingRateLimit(
  actorId: string,
  action: string,
  deps: GradingDeps,
): Promise<void> {
  const limiter = deps.rateLimiter ?? getRateLimiter();
  const limits = deps.rateLimit ?? DEFAULT_MUTATION_RATE_LIMIT;
  const result = await limiter.consume(
    `grading:${action}:user:${actorId}`,
    limits.limit,
    limits.windowSeconds,
  );
  if (!result.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((result.resetAt.getTime() - Date.now()) / 1000),
    );
    throw new RateLimitError(retryAfterSeconds);
  }
}

const assignmentForGradingSelect = {
  id: true,
  labId: true,
  title: true,
  dueAt: true,
  allowLateSubmission: true,
  latePenaltyPercent: true,
  lab: { select: { id: true, code: true, name: true, status: true } },
  batches: { select: { batchId: true } },
  questions: {
    orderBy: { order: "asc" as const },
    select: {
      id: true,
      order: true,
      points: true,
      problemId: true,
      problem: {
        select: { id: true, slug: true, title: true, difficulty: true },
      },
    },
  },
} satisfies Prisma.AssignmentSelect;

type AssignmentForGrading = Prisma.AssignmentGetPayload<{
  select: typeof assignmentForGradingSelect;
}>;

async function loadTeacherAssignment(
  client: TeachingDbClient,
  labId: string,
  assignmentId: string,
): Promise<AssignmentForGrading> {
  const assignment = await client.assignment.findFirst({
    where: { id: assignmentId, labId },
    select: assignmentForGradingSelect,
  });
  if (!assignment) throw new NotFoundError("Assignment not found.");
  return assignment;
}

async function loadAnyAssignment(
  client: TeachingDbClient,
  assignmentId: string,
): Promise<AssignmentForGrading> {
  const assignment = await client.assignment.findUnique({
    where: { id: assignmentId },
    select: assignmentForGradingSelect,
  });
  if (!assignment) throw new NotFoundError("Assignment not found.");
  return assignment;
}

function totalPointsForAssignment(assignment: {
  questions: Array<{ points: number }>;
}): number {
  return assignment.questions.reduce((sum, question) => sum + question.points, 0);
}

function isBatchTargeted(
  studentBatchIds: string[],
  targetBatchIds: Set<string>,
): boolean {
  // No assignment batch rows means the assignment targets the whole lab.
  return (
    targetBatchIds.size === 0 ||
    studentBatchIds.some((id) => targetBatchIds.has(id))
  );
}

async function requireStudentEnrollment(
  client: TeachingDbClient,
  labId: string,
  assignment: { batches: Array<{ batchId: string }> },
  studentId: string,
  options: { requireActiveTargeted: boolean },
) {
  const enrollments = await client.labEnrollment.findMany({
    where: { labId, studentId },
    select: { id: true, batchId: true, status: true },
  });
  if (enrollments.length === 0) {
    throw new NotFoundError("Student not found.");
  }
  if (options.requireActiveTargeted) {
    const targetBatches = new Set(assignment.batches.map((entry) => entry.batchId));
    const eligible = enrollments.some(
      (enrollment) =>
        enrollment.status === "ACTIVE" &&
        isBatchTargeted([enrollment.batchId], targetBatches),
    );
    if (!eligible) throw new NotFoundError("Student not found.");
  }
}

// ---------------------------------------------------------------------------
// Gradebook and grade detail
// ---------------------------------------------------------------------------

const batchFilterSelect = {
  batch: { select: { id: true, code: true, name: true } },
} satisfies Prisma.LabBatchSelect;

async function loadLabBatches(client: TeachingDbClient, labId: string) {
  const rows = await client.labBatch.findMany({
    where: { labId },
    orderBy: { batch: { code: "asc" } },
    select: batchFilterSelect,
  });
  const seen = new Set<string>();
  return rows
    .map((row) => row.batch)
    .filter((batch) => {
      if (seen.has(batch.id)) return false;
      seen.add(batch.id);
      return true;
    });
}

export async function getTeacherGradebook(
  userId: string,
  query: GradebookQuery,
) {
  const scope = await requireTeacherLabScope(userId);
  const labId = scope.lab.id;
  const assignmentOptions = await prisma.assignment.findMany({
    where: { labId },
    orderBy: [{ dueAt: "desc" }, { title: "asc" }],
    select: { id: true, title: true, status: true, dueAt: true },
  });
  const batches = await loadLabBatches(prisma, labId);
  if (query.batchId) {
    const allowed = batches.some((batch) => batch.id === query.batchId);
    if (!allowed) throw new NotFoundError("Batch not found.");
  }

  const selectedAssignmentId = query.assignmentId ?? assignmentOptions[0]?.id ?? null;
  if (query.assignmentId && !selectedAssignmentId) {
    throw new NotFoundError("Assignment not found.");
  }
  if (query.assignmentId && !assignmentOptions.some((entry) => entry.id === query.assignmentId)) {
    throw new NotFoundError("Assignment not found.");
  }

  const emptyResult = {
    lab: scope.lab,
    assignment: null,
    assignments: assignmentOptions,
    batches,
    items: [] as Array<{
      studentId: string;
      studentCode: string;
      rollNumber: string | null;
      studentName: string;
      batch: { id: string; code: string; name: string } | null;
      gradeId: string | null;
      status: GradeStatus | "NOT_SUBMITTED";
      autoScore: number | null;
      finalScore: number | null;
      totalPoints: number;
      isLate: boolean;
      feedback: string | null;
      finalizedAt: Date | null;
      gradedByName: string | null;
      submittedCount: number;
      acceptedCount: number;
      lastSubmittedAt: Date | null;
      adjusted: boolean;
    }>,
    meta: pageMeta(query.page, query.pageSize, 0),
  };
  if (!selectedAssignmentId) return emptyResult;

  const assignment = await loadTeacherAssignment(prisma, labId, selectedAssignmentId);
  const targetBatches = new Set(assignment.batches.map((entry) => entry.batchId));
  const enrollments = await prisma.labEnrollment.findMany({
    where: {
      labId,
      status: "ACTIVE",
      ...(query.batchId ? { batchId: query.batchId } : {}),
    },
    orderBy: { student: { user: { name: "asc" } } },
    select: {
      batchId: true,
      student: {
        select: {
          id: true,
          studentId: true,
          rollNumber: true,
          user: { select: { name: true } },
        },
      },
    },
  });

  const studentMap = new Map<
    string,
    {
      student: {
        id: string;
        studentId: string;
        rollNumber: string | null;
        user: { name: string };
      };
      batchIds: string[];
    }
  >();
  for (const enrollment of enrollments) {
    const existing = studentMap.get(enrollment.student.id);
    if (existing) {
      existing.batchIds.push(enrollment.batchId);
    } else {
      studentMap.set(enrollment.student.id, {
        student: enrollment.student,
        batchIds: [enrollment.batchId],
      });
    }
  }
  const batchById = new Map(batches.map((batch) => [batch.id, batch]));
  const assigned = [...studentMap.values()].filter((entry) =>
    isBatchTargeted(entry.batchIds, targetBatches),
  );
  const studentIds = assigned.map((entry) => entry.student.id);
  const totalPoints = totalPointsForAssignment(assignment);

  const [grades, submissions] = studentIds.length > 0
    ? await Promise.all([
        prisma.assignmentGrade.findMany({
          where: { assignmentId: assignment.id, studentId: { in: studentIds } },
          include: {
            gradedBy: { select: { name: true } },
            _count: { select: { adjustments: true } },
            questionGrades: {
              select: { _count: { select: { adjustments: true } } },
            },
          },
        }),
        prisma.submission.findMany({
          where: {
            isRunOnly: false,
            studentId: { in: studentIds },
            assignmentQuestion: { assignmentId: assignment.id },
          },
          select: { studentId: true, status: true, submittedAt: true },
        }),
      ])
    : [[], []];
  const gradeByStudent = new Map(grades.map((grade) => [grade.studentId, grade]));
  const submissionStats = new Map<
    string,
    { submittedCount: number; acceptedCount: number; lastSubmittedAt: Date | null }
  >();
  for (const submission of submissions) {
    const current = submissionStats.get(submission.studentId) ?? {
      submittedCount: 0,
      acceptedCount: 0,
      lastSubmittedAt: null,
    };
    current.submittedCount += 1;
    if (submission.status === "ACCEPTED") current.acceptedCount += 1;
    if (
      !current.lastSubmittedAt ||
      submission.submittedAt.getTime() > current.lastSubmittedAt.getTime()
    ) {
      current.lastSubmittedAt = submission.submittedAt;
    }
    submissionStats.set(submission.studentId, current);
  }

  const q = query.q?.trim().toLowerCase();
  const items = assigned
    .map((entry) => {
      const grade = gradeByStudent.get(entry.student.id) ?? null;
      const stats = submissionStats.get(entry.student.id) ?? {
        submittedCount: 0,
        acceptedCount: 0,
        lastSubmittedAt: null,
      };
      const effectiveStatus: GradeStatus | "NOT_SUBMITTED" = grade
        ? grade.status
        : stats.submittedCount > 0
          ? "PENDING"
          : "NOT_SUBMITTED";
      const batch =
        entry.batchIds.map((id) => batchById.get(id)).find(Boolean) ?? null;
      const adjusted =
        grade !== null &&
        (grade._count.adjustments > 0 ||
          grade.questionGrades.some((question) => question._count.adjustments > 0));
      return {
        studentId: entry.student.id,
        studentCode: entry.student.studentId,
        rollNumber: entry.student.rollNumber,
        studentName: entry.student.user.name,
        batch,
        gradeId: grade?.id ?? null,
        status: effectiveStatus,
        autoScore: grade ? grade.autoScore : null,
        finalScore: grade ? grade.finalScore : null,
        totalPoints,
        isLate: grade?.isLate ?? false,
        feedback: grade?.feedback ?? null,
        finalizedAt: grade?.finalizedAt ?? null,
        gradedByName: grade?.gradedBy?.name ?? null,
        submittedCount: stats.submittedCount,
        acceptedCount: stats.acceptedCount,
        lastSubmittedAt: stats.lastSubmittedAt,
        adjusted,
      };
    })
    .filter((item) => {
      if (q) {
        const haystack = [
          item.studentName,
          item.studentCode,
          item.rollNumber ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (query.status && item.status !== query.status) return false;
      return true;
    })
    .sort((left, right) => {
      const direction = query.order === "desc" ? -1 : 1;
      switch (query.sort) {
        case "status":
          return (
            direction *
              left.status.localeCompare(right.status) ||
            left.studentName.localeCompare(right.studentName)
          );
        case "finalScore": {
          const leftScore = left.finalScore ?? -1;
          const rightScore = right.finalScore ?? -1;
          return direction * (leftScore - rightScore) || left.studentName.localeCompare(right.studentName);
        }
        case "submittedAt": {
          const leftTime = left.lastSubmittedAt?.getTime() ?? 0;
          const rightTime = right.lastSubmittedAt?.getTime() ?? 0;
          return direction * (leftTime - rightTime) || left.studentName.localeCompare(right.studentName);
        }
        default:
          return direction * left.studentName.localeCompare(right.studentName);
      }
    });

  const total = items.length;
  const start = (query.page - 1) * query.pageSize;
  return {
    lab: scope.lab,
    assignment: {
      id: assignment.id,
      title: assignment.title,
      labId: assignment.labId,
      dueAt: assignment.dueAt,
      allowLateSubmission: assignment.allowLateSubmission,
      latePenaltyPercent: assignment.latePenaltyPercent,
      totalPoints,
      questionCount: assignment.questions.length,
      batches: assignment.batches.map((entry) => entry.batchId),
    },
    assignments: assignmentOptions,
    batches,
    items: items.slice(start, start + query.pageSize),
    meta: pageMeta(query.page, query.pageSize, total),
  };
}

const gradeDetailSelect = {
  id: true,
  assignmentId: true,
  studentId: true,
  autoScore: true,
  finalScore: true,
  feedback: true,
  status: true,
  isLate: true,
  gradedById: true,
  finalizedAt: true,
  createdAt: true,
  updatedAt: true,
  assignment: {
    select: {
      id: true,
      labId: true,
      title: true,
      dueAt: true,
      allowLateSubmission: true,
      latePenaltyPercent: true,
      lab: { select: { id: true, code: true, name: true } },
      batches: { select: { batchId: true } },
      questions: {
        orderBy: { order: "asc" as const },
        select: {
          id: true,
          order: true,
          points: true,
          problem: {
            select: { id: true, slug: true, title: true, difficulty: true },
          },
        },
      },
    },
  },
  student: {
    select: {
      id: true,
      studentId: true,
      rollNumber: true,
      user: { select: { name: true, email: true } },
      batch: { select: { id: true, code: true, name: true } },
    },
  },
  adjustments: {
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    include: {
      adjustedBy: { select: { id: true, name: true, role: true } },
    },
  },
  gradedBy: { select: { id: true, name: true, role: true } },
  questionGrades: {
    include: {
      adjustments: {
        orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
        include: {
          adjustedBy: { select: { id: true, name: true, role: true } },
        },
      },
    },
  },
} satisfies Prisma.AssignmentGradeSelect;

type GradeDetailRecord = Prisma.AssignmentGradeGetPayload<{
  select: typeof gradeDetailSelect;
}>;

function mapAdjustmentEntry(adjustment: {
  id: string;
  previousScore: number;
  newScore: number;
  reason: string;
  createdAt: Date;
  adjustedBy: { id: string; name: string; role: Role };
}) {
  return {
    id: adjustment.id,
    previousScore: adjustment.previousScore,
    newScore: adjustment.newScore,
    reason: adjustment.reason,
    createdAt: adjustment.createdAt,
    adjustedBy: adjustment.adjustedBy,
  };
}

async function loadGradeDetail(
  client: TeachingDbClient,
  assignmentId: string,
  studentId: string,
  options: {
    teacherLabId?: string;
    requireActiveTargeted?: boolean;
  },
) {
  const assignment = await client.assignment.findFirst({
    where: {
      id: assignmentId,
      ...(options.teacherLabId ? { labId: options.teacherLabId } : {}),
    },
    select: assignmentForGradingSelect,
  });
  if (!assignment) throw new NotFoundError("Assignment not found.");

  const student = await client.student.findUnique({
    where: { id: studentId },
    select: {
      id: true,
      studentId: true,
      rollNumber: true,
      user: { select: { name: true, email: true } },
      batch: { select: { id: true, code: true, name: true } },
    },
  });
  if (!student) throw new NotFoundError("Student not found.");
  if (options.teacherLabId) {
    await requireStudentEnrollment(
      client,
      options.teacherLabId,
      assignment,
      studentId,
      {
        requireActiveTargeted: options.requireActiveTargeted === true,
      },
    );
  }

  const grade: GradeDetailRecord | null = await client.assignmentGrade.findUnique({
    where: { assignmentId_studentId: { assignmentId, studentId } },
    select: gradeDetailSelect,
  });
  const questionIds = assignment.questions.map((question) => question.id);
  const submissions = await client.submission.findMany({
    where: {
      studentId,
      isRunOnly: false,
      assignmentQuestion: { assignmentId },
    },
    orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
    take: 200,
    select: {
      id: true,
      assignmentQuestionId: true,
      status: true,
      language: true,
      submittedAt: true,
      completedAt: true,
      passedTests: true,
      totalTests: true,
      executionTimeMs: true,
      memoryKb: true,
    },
  });
  const submissionsByQuestion = new Map<string, typeof submissions>();
  for (const submission of submissions) {
    if (!submission.assignmentQuestionId) continue;
    const list = submissionsByQuestion.get(submission.assignmentQuestionId) ?? [];
    list.push(submission);
    submissionsByQuestion.set(submission.assignmentQuestionId, list);
  }
  const questionGradeByQuestion = new Map(
    (grade?.questionGrades ?? []).map((entry) => [
      entry.assignmentQuestionId,
      entry,
    ]),
  );
  const totalPoints = totalPointsForAssignment(assignment);
  const status: GradeStatus = grade?.status ?? "PENDING";
  const autoScore = grade?.autoScore ?? 0;
  const finalScore = grade?.finalScore ?? 0;
  const isLate = grade?.isLate ?? false;
  const feedback = grade?.feedback ?? null;

  const questionDetails = assignment.questions.map((question) => {
    const questionGrade = questionGradeByQuestion.get(question.id) ?? null;
    const attempts = submissionsByQuestion.get(question.id) ?? [];
    return {
      assignmentQuestionId: question.id,
      order: question.order,
      points: question.points,
      problem: question.problem,
      autoScore: questionGrade?.autoScore ?? 0,
      finalScore: questionGrade?.finalScore ?? 0,
      feedback: questionGrade?.feedback ?? null,
      acceptedSubmissionId: questionGrade?.acceptedSubmissionId ?? null,
      evaluatedAt: questionGrade?.evaluatedAt ?? null,
      adjusted:
        (questionGrade?.adjustments.length ?? 0) > 0 ||
        (questionGrade
          ? questionGrade.finalScore !== questionGrade.autoScore
          : false),
      attempts: attempts.length,
      acceptedAttempts: attempts.filter((entry) => entry.status === "ACCEPTED")
        .length,
      latestSubmission: attempts[0] ?? null,
      adjustments: (questionGrade?.adjustments ?? []).map((adjustment) => ({
        ...mapAdjustmentEntry(adjustment),
        scope: "QUESTION" as const,
        assignmentQuestionId: question.id,
      })),
    };
  });

  const adjustmentHistory = [
    ...(grade?.adjustments ?? []).map((adjustment) => ({
      ...mapAdjustmentEntry(adjustment),
      scope: "ASSIGNMENT" as const,
      assignmentQuestionId: null,
    })),
    ...questionDetails.flatMap((question) => question.adjustments),
  ].sort((left, right) => {
    const diff = left.createdAt.getTime() - right.createdAt.getTime();
    return diff !== 0 ? diff : left.id.localeCompare(right.id);
  });

  return {
    assignment: {
      id: assignment.id,
      labId: assignment.labId,
      lab: assignment.lab,
      title: assignment.title,
      dueAt: assignment.dueAt,
      allowLateSubmission: assignment.allowLateSubmission,
      latePenaltyPercent: assignment.latePenaltyPercent,
      totalPoints,
      questionCount: assignment.questions.length,
      batches: assignment.batches.map((entry) => entry.batchId),
    },
    student,
    grade: {
      id: grade?.id ?? null,
      status,
      autoScore,
      finalScore,
      percentage: gradePercentage(finalScore, totalPoints),
      autoPercentage: gradePercentage(autoScore, totalPoints),
      isLate,
      feedback,
      gradedBy: grade?.gradedBy ?? null,
      finalizedAt: grade?.finalizedAt ?? null,
      createdAt: grade?.createdAt ?? null,
      updatedAt: grade?.updatedAt ?? null,
      isFinalized: status === "REVIEWED",
      adjusted: adjustmentHistory.length > 0 || finalScore !== autoScore,
      adjustments: adjustmentHistory,
    },
    questions: questionDetails,
    submissions: submissions.map((submission) => ({
      ...submission,
      attemptNumber:
        submissions
          .filter(
            (entry) =>
              entry.assignmentQuestionId === submission.assignmentQuestionId,
          )
          .findIndex((entry) => entry.id === submission.id) + 1,
    })),
    submissionCount: submissions.length,
    acceptedSubmissionCount: submissions.filter(
      (entry) => entry.status === "ACCEPTED",
    ).length,
    questionIds,
  };
}

export async function getTeacherGradeDetail(
  userId: string,
  studentId: string,
  assignmentId: string,
) {
  const scope = await requireTeacherLabScope(userId);
  const detail = await loadGradeDetail(prisma, assignmentId, studentId, {
    teacherLabId: scope.lab.id,
    requireActiveTargeted: false,
  });
  return { ...detail, lab: scope.lab };
}

export async function getAdminGradeDetail(
  studentId: string,
  assignmentId: string,
) {
  return loadGradeDetail(prisma, assignmentId, studentId, {});
}

// ---------------------------------------------------------------------------
// Manual marks, feedback, finalization, recalculation
// ---------------------------------------------------------------------------

async function applyMarksAdjustmentCore(
  options: {
    actor: TeachingServiceContext;
    assignment: AssignmentForGrading;
    studentId: string;
    input: MarksAdjustmentInput;
    allowFinalized: boolean;
  },
  deps: GradingDeps,
) {
  const { actor, assignment, studentId, input, allowFinalized } = options;
  const now = deps.now ? deps.now() : new Date();

  const result = await prisma.$transaction(async (tx) => {
    const recalc = await recalculateAssignmentGradeTx(
      tx,
      assignment.id,
      studentId,
      {
        now,
        allowFinalizedOverride: allowFinalized,
      },
    );
    const grade = await tx.assignmentGrade.findUnique({
      where: { id: recalc.gradeId },
      include: {
        questionGrades: { orderBy: { assignmentQuestionId: "asc" } },
        adjustments: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
        },
      },
    });
    if (!grade) throw new NotFoundError("Grade not found.");
    const wasFinalized = grade.status === "REVIEWED";
    if (wasFinalized && !allowFinalized) {
      throw new ConflictError(
        "This grade is finalized. Only a super admin override can change finalized marks.",
        "GRADE_FINALIZED",
      );
    }
    let overrideReason: string | null = null;
    if (wasFinalized) {
      overrideReason = requireOverrideReason(
        input.overrideReason,
        "modify a finalized grade",
      );
    }
    const questionRows = assignment.questions.map((question) => ({
      id: question.id,
      points: question.points,
    }));
    const assignmentTotal = questionRows.reduce(
      (sum, question) => sum + question.points,
      0,
    );
    const newScore = input.newScore;
    if (!Number.isInteger(newScore) || newScore < 0) {
      throw new ValidationError("Validation failed.", [
        { path: "newScore", message: "Marks must be a non-negative whole number" },
      ]);
    }

    if (input.scope === "QUESTION") {
      if (!input.assignmentQuestionId) {
        throw new ValidationError("Validation failed.", [
          {
            path: "assignmentQuestionId",
            message: "Select the assignment question to adjust",
          },
        ]);
      }
      const targetQuestion = questionRows.find(
        (question) => question.id === input.assignmentQuestionId,
      );
      if (!targetQuestion) {
        throw new NotFoundError("Assignment question not found.");
      }
      if (newScore > targetQuestion.points) {
        throw new ValidationError("Validation failed.", [
          {
            path: "newScore",
            message: `Marks cannot exceed the question maximum of ${targetQuestion.points}.`,
          },
        ]);
      }
      const questionGrade = grade.questionGrades.find(
        (entry) => entry.assignmentQuestionId === targetQuestion.id,
      );
      if (!questionGrade) {
        throw new NotFoundError("Assignment question not found.");
      }
      const previousScore = questionGrade.finalScore;
      await tx.marksAdjustment.create({
        data: {
          questionGradeId: questionGrade.id,
          previousScore,
          newScore,
          reason: input.reason,
          adjustedById: actor.actorId,
        },
      });
      await tx.questionGrade.update({
        where: { id: questionGrade.id },
        data: { finalScore: newScore },
      });
      const questionFinalSum = grade.questionGrades.reduce(
        (sum, entry) =>
          sum +
          (entry.id === questionGrade.id ? newScore : entry.finalScore),
        0,
      );
      const latestAssignmentAdjustment = grade.adjustments[0] ?? null;
      const nextFinalScore = latestAssignmentAdjustment
        ? latestAssignmentAdjustment.newScore
        : questionFinalSum;
      const nextStatus: GradeStatus = wasFinalized ? "REVIEWED" : "NEEDS_REVIEW";
      await tx.assignmentGrade.update({
        where: { id: grade.id },
        data: { finalScore: nextFinalScore, status: nextStatus },
      });
      await auditTeachingAction(
        actor,
        {
          action: wasFinalized
            ? "GRADE_OVERRIDE_MARKS_ADJUSTED"
            : "GRADE_MARKS_ADJUSTED",
          entityType: "AssignmentGrade",
          entityId: grade.id,
          metadata: {
            scope: "QUESTION",
            assignmentId: assignment.id,
            studentId,
            assignmentQuestionId: targetQuestion.id,
            previousMarks: previousScore,
            updatedMarks: newScore,
            previousFinalScore: grade.finalScore,
            updatedFinalScore: nextFinalScore,
            reason: input.reason,
            overrideReason,
            actorId: actor.actorId,
            adjustedAt: now.toISOString(),
          },
        },
        tx,
      );
    } else {
      if (newScore > assignmentTotal) {
        throw new ValidationError("Validation failed.", [
          {
            path: "newScore",
            message: `Marks cannot exceed the assignment maximum of ${assignmentTotal}.`,
          },
        ]);
      }
      const previousScore = grade.finalScore;
      await tx.marksAdjustment.create({
        data: {
          assignmentGradeId: grade.id,
          previousScore,
          newScore,
          reason: input.reason,
          adjustedById: actor.actorId,
        },
      });
      const nextStatus: GradeStatus = wasFinalized ? "REVIEWED" : "NEEDS_REVIEW";
      await tx.assignmentGrade.update({
        where: { id: grade.id },
        data: { finalScore: newScore, status: nextStatus },
      });
      await auditTeachingAction(
        actor,
        {
          action: wasFinalized
            ? "GRADE_OVERRIDE_MARKS_ADJUSTED"
            : "GRADE_MARKS_ADJUSTED",
          entityType: "AssignmentGrade",
          entityId: grade.id,
          metadata: {
            scope: "ASSIGNMENT",
            assignmentId: assignment.id,
            studentId,
            assignmentQuestionId: null,
            previousMarks: previousScore,
            updatedMarks: newScore,
            previousFinalScore: previousScore,
            updatedFinalScore: newScore,
            reason: input.reason,
            overrideReason,
            actorId: actor.actorId,
            adjustedAt: now.toISOString(),
          },
        },
        tx,
      );
    }
    return { gradeId: grade.id };
  });

  await markLeaderboardDirty();
  return getAdminGradeDetail(studentId, assignment.id).then((detail) => ({
    ...detail,
    gradeId: result.gradeId,
  }));
}

async function updateGradeFeedbackCore(
  options: {
    actor: TeachingServiceContext;
    assignment: AssignmentForGrading;
    studentId: string;
    input: GradeFeedbackUpdateInput;
    allowFinalized: boolean;
  },
  deps: GradingDeps,
) {
  const { actor, assignment, studentId, input, allowFinalized } = options;
  const now = deps.now ? deps.now() : new Date();
  const questionIds = new Set(assignment.questions.map((question) => question.id));
  for (const entry of input.questionFeedback ?? []) {
    if (!questionIds.has(entry.assignmentQuestionId)) {
      throw new ValidationError("Validation failed.", [
        {
          path: "questionFeedback",
          message: "Question feedback must reference a question in this assignment",
        },
      ]);
    }
  }
  await prisma.$transaction(async (tx) => {
    const recalc = await recalculateAssignmentGradeTx(
      tx,
      assignment.id,
      studentId,
      { now, allowFinalizedOverride: allowFinalized },
    );
    const grade = await tx.assignmentGrade.findUnique({
      where: { id: recalc.gradeId },
      include: { questionGrades: true },
    });
    if (!grade) throw new NotFoundError("Grade not found.");
    const wasFinalized = grade.status === "REVIEWED";
    if (wasFinalized && !allowFinalized) {
      throw new ConflictError(
        "This grade is finalized. Only a super admin override can change finalized feedback.",
        "GRADE_FINALIZED",
      );
    }
    let overrideReason: string | null = null;
    if (wasFinalized) {
      overrideReason = requireOverrideReason(
        input.overrideReason,
        "modify feedback on a finalized grade",
      );
    }
    if (input.feedback !== undefined) {
      await tx.assignmentGrade.update({
        where: { id: grade.id },
        data: {
          feedback: input.feedback,
          status: wasFinalized ? "REVIEWED" : "NEEDS_REVIEW",
        },
      });
    } else if (!wasFinalized) {
      await tx.assignmentGrade.update({
        where: { id: grade.id },
        data: { status: "NEEDS_REVIEW" },
      });
    }
    for (const entry of input.questionFeedback ?? []) {
      await tx.questionGrade.update({
        where: {
          assignmentGradeId_assignmentQuestionId: {
            assignmentGradeId: grade.id,
            assignmentQuestionId: entry.assignmentQuestionId,
          },
        },
        data: { feedback: entry.feedback ?? null },
      });
    }
    await auditTeachingAction(
      actor,
      {
        action: wasFinalized
          ? "GRADE_OVERRIDE_FEEDBACK_UPDATED"
          : "GRADE_FEEDBACK_UPDATED",
        entityType: "AssignmentGrade",
        entityId: grade.id,
        metadata: {
          assignmentId: assignment.id,
          studentId,
          feedback:
            input.feedback !== undefined ? input.feedback : grade.feedback,
          questionFeedbackCount: input.questionFeedback?.length ?? 0,
          overrideReason,
          actorId: actor.actorId,
          updatedAt: now.toISOString(),
        },
      },
      tx,
    );
  });
  await markLeaderboardDirty();
  return getAdminGradeDetail(studentId, assignment.id);
}

async function finalizeGradeCore(
  options: {
    actor: TeachingServiceContext;
    assignment: AssignmentForGrading;
    studentId: string;
    input: GradeFinalizeInput;
    allowFinalized: boolean;
  },
  deps: GradingDeps,
) {
  const { actor, assignment, studentId, input, allowFinalized } = options;
  const now = deps.now ? deps.now() : new Date();
  await prisma.$transaction(async (tx) => {
    const recalc = await recalculateAssignmentGradeTx(
      tx,
      assignment.id,
      studentId,
      { now, allowFinalizedOverride: allowFinalized },
    );
    const grade = await tx.assignmentGrade.findUnique({
      where: { id: recalc.gradeId },
    });
    if (!grade) throw new NotFoundError("Grade not found.");
    if (grade.status === "REVIEWED") {
      let overrideReason: string | null = null;
      if (allowFinalized) {
        overrideReason = requireOverrideReason(
          input.overrideReason,
          "modify a finalized grade",
        );
      } else {
        throw new ConflictError(
          "This grade is already finalized and cannot be modified.",
          "GRADE_FINALIZED",
        );
      }
      if (input.feedback !== undefined) {
        await tx.assignmentGrade.update({
          where: { id: grade.id },
          data: { feedback: input.feedback },
        });
      }
      await auditTeachingAction(
        actor,
        {
          action: "GRADE_OVERRIDE_FINALIZATION_UPDATED",
          entityType: "AssignmentGrade",
          entityId: grade.id,
          metadata: {
            assignmentId: assignment.id,
            studentId,
            autoScore: grade.autoScore,
            finalScore: grade.finalScore,
            overrideReason,
            actorId: actor.actorId,
            finalizedAt: grade.finalizedAt?.toISOString() ?? null,
          },
        },
        tx,
      );
      return;
    }
    const updated = await tx.assignmentGrade.update({
      where: { id: grade.id },
      data: {
        ...(input.feedback !== undefined ? { feedback: input.feedback } : {}),
        status: "REVIEWED",
        gradedById: actor.actorId,
        finalizedAt: now,
      },
    });
    await auditTeachingAction(
      actor,
      {
        action: "GRADE_FINALIZED",
        entityType: "AssignmentGrade",
        entityId: grade.id,
        metadata: {
          assignmentId: assignment.id,
          studentId,
          autoScore: updated.autoScore,
          finalScore: updated.finalScore,
          feedback: updated.feedback,
          gradedById: actor.actorId,
          finalizedAt: now.toISOString(),
        },
      },
      tx,
    );
  });
  await markLeaderboardDirty();
  return getAdminGradeDetail(studentId, assignment.id);
}

async function recalculateGradeCore(
  options: {
    actor: TeachingServiceContext;
    assignment: AssignmentForGrading;
    studentId: string;
    allowFinalized: boolean;
    overrideReason?: string | null;
  },
  deps: GradingDeps,
) {
  const { actor, assignment, studentId, allowFinalized } = options;
  const now = deps.now ? deps.now() : new Date();
  await prisma.$transaction(async (tx) => {
    const before = await tx.assignmentGrade.findUnique({
      where: {
        assignmentId_studentId: {
          assignmentId: assignment.id,
          studentId,
        },
      },
      select: { id: true, status: true, autoScore: true, finalScore: true },
    });
    let overrideReason: string | null = null;
    if (before?.status === "REVIEWED") {
      if (!allowFinalized) {
        throw new ConflictError(
          "This grade is finalized and cannot be recalculated.",
          "GRADE_FINALIZED",
        );
      }
      overrideReason = requireOverrideReason(
        options.overrideReason,
        "recalculate a finalized grade",
      );
    }
    const result = await recalculateAssignmentGradeTx(
      tx,
      assignment.id,
      studentId,
      { now, allowFinalizedOverride: allowFinalized },
    );
    await auditTeachingAction(
      actor,
      {
        action:
          before?.status === "REVIEWED"
            ? "GRADE_OVERRIDE_RECALCULATED"
            : "GRADE_RECALCULATED",
        entityType: "AssignmentGrade",
        entityId: result.gradeId,
        metadata: {
          assignmentId: assignment.id,
          studentId,
          previousStatus: before?.status ?? null,
          previousAutoScore: before?.autoScore ?? null,
          previousFinalScore: before?.finalScore ?? null,
          autoScore: result.autoScore,
          finalScore: result.finalScore,
          status: result.status,
          overrideReason,
          actorId: actor.actorId,
          recalculatedAt: now.toISOString(),
        },
      },
      tx,
    );
  });
  await markLeaderboardDirty();
  return getAdminGradeDetail(studentId, assignment.id);
}

// Public teacher operations

export async function adjustTeacherGradeMarks(
  userId: string,
  studentId: string,
  assignmentId: string,
  input: MarksAdjustmentInput,
  context: TeachingServiceContext,
  deps: GradingDeps = {},
) {
  if (context.actorRole !== "TEACHER") {
    throw new ForbiddenError("Teacher access is required.", "FORBIDDEN");
  }
  const scope = await requireTeacherLabScope(userId);
  const assignment = await loadTeacherAssignment(prisma, scope.lab.id, assignmentId);
  await requireStudentEnrollment(prisma, scope.lab.id, assignment, studentId, {
    requireActiveTargeted: true,
  });
  await consumeGradingRateLimit(context.actorId, "adjust", deps);
  return applyMarksAdjustmentCore(
    { actor: context, assignment, studentId, input, allowFinalized: false },
    deps,
  );
}

export async function updateTeacherGradeFeedback(
  userId: string,
  studentId: string,
  assignmentId: string,
  input: GradeFeedbackUpdateInput,
  context: TeachingServiceContext,
  deps: GradingDeps = {},
) {
  if (context.actorRole !== "TEACHER") {
    throw new ForbiddenError("Teacher access is required.", "FORBIDDEN");
  }
  const scope = await requireTeacherLabScope(userId);
  const assignment = await loadTeacherAssignment(prisma, scope.lab.id, assignmentId);
  await requireStudentEnrollment(prisma, scope.lab.id, assignment, studentId, {
    requireActiveTargeted: true,
  });
  await consumeGradingRateLimit(context.actorId, "feedback", deps);
  return updateGradeFeedbackCore(
    { actor: context, assignment, studentId, input, allowFinalized: false },
    deps,
  );
}

export async function finalizeTeacherGrade(
  userId: string,
  studentId: string,
  assignmentId: string,
  input: GradeFinalizeInput,
  context: TeachingServiceContext,
  deps: GradingDeps = {},
) {
  if (context.actorRole !== "TEACHER") {
    throw new ForbiddenError("Teacher access is required.", "FORBIDDEN");
  }
  const scope = await requireTeacherLabScope(userId);
  const assignment = await loadTeacherAssignment(prisma, scope.lab.id, assignmentId);
  await requireStudentEnrollment(prisma, scope.lab.id, assignment, studentId, {
    requireActiveTargeted: true,
  });
  await consumeGradingRateLimit(context.actorId, "finalize", deps);
  return finalizeGradeCore(
    { actor: context, assignment, studentId, input, allowFinalized: false },
    deps,
  );
}

export async function recalculateTeacherGrade(
  userId: string,
  studentId: string,
  assignmentId: string,
  context: TeachingServiceContext,
  deps: GradingDeps = {},
) {
  if (context.actorRole !== "TEACHER") {
    throw new ForbiddenError("Teacher access is required.", "FORBIDDEN");
  }
  const scope = await requireTeacherLabScope(userId);
  const assignment = await loadTeacherAssignment(prisma, scope.lab.id, assignmentId);
  await requireStudentEnrollment(prisma, scope.lab.id, assignment, studentId, {
    requireActiveTargeted: true,
  });
  await consumeGradingRateLimit(context.actorId, "recalculate", deps);
  return recalculateGradeCore(
    {
      actor: context,
      assignment,
      studentId,
      allowFinalized: false,
    },
    deps,
  );
}

// Public super-admin operations (global access + audited finalized overrides)

export async function adjustAdminGradeMarks(
  studentId: string,
  assignmentId: string,
  input: MarksAdjustmentInput,
  context: TeachingServiceContext,
  deps: GradingDeps = {},
) {
  if (!isSuperAdmin(context)) {
    throw new ForbiddenError(
      "Super admin access is required.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  const assignment = await loadAnyAssignment(prisma, assignmentId);
  await consumeGradingRateLimit(context.actorId, "admin-adjust", deps);
  return applyMarksAdjustmentCore(
    { actor: context, assignment, studentId, input, allowFinalized: true },
    deps,
  );
}

export async function updateAdminGradeFeedback(
  studentId: string,
  assignmentId: string,
  input: GradeFeedbackUpdateInput,
  context: TeachingServiceContext,
  deps: GradingDeps = {},
) {
  if (!isSuperAdmin(context)) {
    throw new ForbiddenError(
      "Super admin access is required.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  const assignment = await loadAnyAssignment(prisma, assignmentId);
  await consumeGradingRateLimit(context.actorId, "admin-feedback", deps);
  return updateGradeFeedbackCore(
    { actor: context, assignment, studentId, input, allowFinalized: true },
    deps,
  );
}

export async function finalizeAdminGrade(
  studentId: string,
  assignmentId: string,
  input: GradeFinalizeInput,
  context: TeachingServiceContext,
  deps: GradingDeps = {},
) {
  if (!isSuperAdmin(context)) {
    throw new ForbiddenError(
      "Super admin access is required.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  const assignment = await loadAnyAssignment(prisma, assignmentId);
  await consumeGradingRateLimit(context.actorId, "admin-finalize", deps);
  return finalizeGradeCore(
    { actor: context, assignment, studentId, input, allowFinalized: true },
    deps,
  );
}

export async function recalculateAdminGrade(
  studentId: string,
  assignmentId: string,
  overrideReason: string | null | undefined,
  context: TeachingServiceContext,
  deps: GradingDeps = {},
) {
  if (!isSuperAdmin(context)) {
    throw new ForbiddenError(
      "Super admin access is required.",
      "OVERRIDE_FORBIDDEN",
    );
  }
  const assignment = await loadAnyAssignment(prisma, assignmentId);
  await consumeGradingRateLimit(context.actorId, "admin-recalculate", deps);
  return recalculateGradeCore(
    {
      actor: context,
      assignment,
      studentId,
      allowFinalized: true,
      overrideReason,
    },
    deps,
  );
}

export async function getAdminGradeFilterOptions() {
  const [labs, assignments] = await Promise.all([
    prisma.lab.findMany({
      orderBy: { name: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.assignment.findMany({
      orderBy: [{ dueAt: "desc" }, { title: "asc" }],
      select: {
        id: true,
        title: true,
        status: true,
        lab: { select: { code: true } },
      },
    }),
  ]);
  return { labs, assignments };
}

export async function listAdminGrades(query: AdminGradeListQuery) {
  const where: Prisma.AssignmentGradeWhereInput = {
    ...(query.assignmentId ? { assignmentId: query.assignmentId } : {}),
    ...(query.labId ? { assignment: { labId: query.labId } } : {}),
    ...(query.q
      ? {
          OR: [
            { student: { studentId: { contains: query.q, mode: "insensitive" } } },
            {
              student: {
                rollNumber: { contains: query.q, mode: "insensitive" },
              },
            },
            {
              student: {
                user: { name: { contains: query.q, mode: "insensitive" } },
              },
            },
            {
              assignment: {
                title: { contains: query.q, mode: "insensitive" },
              },
            },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.assignmentGrade.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        status: true,
        autoScore: true,
        finalScore: true,
        feedback: true,
        isLate: true,
        finalizedAt: true,
        updatedAt: true,
        assignment: {
          select: {
            id: true,
            title: true,
            dueAt: true,
            lab: { select: { id: true, code: true, name: true } },
            questions: { select: { points: true } },
          },
        },
        student: {
          select: {
            id: true,
            studentId: true,
            rollNumber: true,
            user: { select: { name: true } },
            batch: { select: { id: true, code: true, name: true } },
          },
        },
        gradedBy: { select: { id: true, name: true, role: true } },
        _count: { select: { adjustments: true } },
      },
    }),
    prisma.assignmentGrade.count({ where }),
  ]);
  return {
    items: rows.map((row) => {
      const totalPoints = row.assignment.questions.reduce(
        (sum, question) => sum + question.points,
        0,
      );
      return {
        id: row.id,
        status: row.status,
        autoScore: row.autoScore,
        finalScore: row.finalScore,
        percentage: gradePercentage(row.finalScore, totalPoints),
        totalPoints,
        feedback: row.feedback,
        isLate: row.isLate,
        finalizedAt: row.finalizedAt,
        updatedAt: row.updatedAt,
        adjusted: row._count.adjustments > 0 || row.finalScore !== row.autoScore,
        assignment: {
          id: row.assignment.id,
          title: row.assignment.title,
          dueAt: row.assignment.dueAt,
          lab: row.assignment.lab,
        },
        student: row.student,
        gradedBy: row.gradedBy,
      };
    }),
    meta: pageMeta(query.page, query.pageSize, total),
  };
}
