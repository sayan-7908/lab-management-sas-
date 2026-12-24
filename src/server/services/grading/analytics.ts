import { gradePercentage, roundPercent } from "@/lib/grading";
import {
  addDaysToLocalDateKey,
  isWithinPeriod,
  localDateKey,
  resolvePeriodWindow,
  type PeriodWindow,
} from "@/lib/leaderboard";
import type { TeacherAnalyticsQuery } from "@/lib/validations/grading";
import { NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import {
  getLeaderboardConfiguration,
  getTeacherLeaderboard,
  type LeaderboardView,
} from "@/server/services/leaderboards";
import {
  requireTeacherLabScope,
  type TeacherLabScope,
} from "@/server/services/teaching/shared";

export interface TeacherActivityWindow {
  periodKey: string;
  start: Date;
  end: Date;
  submissions: number;
  accepted: number;
  activeStudents: number;
  acceptanceRate: number;
}

interface AnalyticsStudent {
  id: string;
  studentId: string;
  rollNumber: string | null;
  name: string;
  batchIds: Set<string>;
}

interface MarkStats {
  gradedStudents: number;
  averageMarks: number | null;
  highestMarks: number | null;
  lowestMarks: number | null;
  averagePercentage: number | null;
}

function computeMarkStats(
  grades: Array<{
    studentId: string;
    finalScore: number;
    status: string;
    autoScore: number;
    questionGrades: Array<{ acceptedSubmissionId: string | null }>;
  }>,
  totalPoints: number,
): MarkStats {
  const graded = grades.filter(
    (grade) =>
      grade.status !== "PENDING" ||
      grade.autoScore > 0 ||
      grade.finalScore > 0 ||
      grade.questionGrades.some((entry) => entry.acceptedSubmissionId !== null),
  );
  if (graded.length === 0) {
    return {
      gradedStudents: 0,
      averageMarks: null,
      highestMarks: null,
      lowestMarks: null,
      averagePercentage: null,
    };
  }
  const scores = graded.map((grade) => grade.finalScore);
  const sum = scores.reduce((total, score) => total + score, 0);
  const percentageSum = scores.reduce(
    (total, score) => total + gradePercentage(score, totalPoints),
    0,
  );
  return {
    gradedStudents: graded.length,
    averageMarks: roundPercent(sum / graded.length),
    highestMarks: Math.max(...scores),
    lowestMarks: Math.min(...scores),
    averagePercentage: roundPercent(percentageSum / graded.length),
  };
}

function acceptedRate(accepted: number, total: number): number {
  return total > 0 ? roundPercent((accepted / total) * 100) : 0;
}

function completionStats(
  studentIds: Set<string>,
  grades: Array<{
    studentId: string;
    questionGrades: Array<{
      assignmentQuestionId: string;
      acceptedSubmissionId: string | null;
    }>;
  }>,
  questionIds: string[],
): { completedStudents: number; completionRate: number } {
  if (studentIds.size === 0) {
    return { completedStudents: 0, completionRate: 0 };
  }
  const gradeByStudent = new Map(grades.map((grade) => [grade.studentId, grade]));
  let completed = 0;
  if (questionIds.length > 0) {
    for (const studentId of studentIds) {
      const grade = gradeByStudent.get(studentId);
      if (!grade) continue;
      const credited = new Set(
        grade.questionGrades
          .filter((entry) => entry.acceptedSubmissionId !== null)
          .map((entry) => entry.assignmentQuestionId),
      );
      if (questionIds.every((questionId) => credited.has(questionId))) {
        completed += 1;
      }
    }
  }
  return {
    completedStudents: completed,
    completionRate: roundPercent((completed / studentIds.size) * 100),
  };
}

export interface TeacherAnalyticsResult {
  lab: TeacherLabScope["lab"];
  generatedAt: Date;
  selectedAssignmentId: string | null;
  summary: {
    activeStudents: number;
    assignedStudentAssignments: number;
    completedStudents: number;
    completionRate: number;
    submissionCount: number;
    acceptedSubmissionCount: number;
    acceptedRate: number;
    gradedStudents: number;
    averagePercentage: number | null;
    pendingEvaluation: number;
  };
  assignments: Array<{
    id: string;
    title: string;
    status: string;
    dueAt: Date;
    allowLateSubmission: boolean;
    latePenaltyPercent: number;
    totalPoints: number;
    questionCount: number;
    assignedStudents: number;
    submissionCount: number;
    acceptedSubmissionCount: number;
    acceptedRate: number;
    completedStudents: number;
    completionRate: number;
    gradedStudents: number;
    averageMarks: number | null;
    highestMarks: number | null;
    lowestMarks: number | null;
    averagePercentage: number | null;
    batches: Array<{
      batch: { id: string; code: string; name: string };
      assignedStudents: number;
      submittedStudents: number;
      completedStudents: number;
      completionRate: number;
      gradedStudents: number;
      averageMarks: number | null;
      highestMarks: number | null;
      lowestMarks: number | null;
      averagePercentage: number | null;
    }>;
    questions: Array<{
      assignmentQuestionId: string;
      order: number;
      points: number;
      problem: { id: string; slug: string; title: string; difficulty: string };
      submissionCount: number;
      acceptedSubmissionCount: number;
      acceptedRate: number;
      acceptedStudentCount: number;
      creditedStudentCount: number;
      gradedStudents: number;
      averageAutoScore: number | null;
      averageFinalScore: number | null;
    }>;
  }>;
  activity: {
    timeZone: string;
    weekly: TeacherActivityWindow;
    monthly: TeacherActivityWindow;
  };
  submissionTrends: Array<{
    date: string;
    submissions: number;
    accepted: number;
  }>;
  rankings: {
    allTime: LeaderboardView;
    weekly: LeaderboardView;
    monthly: LeaderboardView;
  };
}

export async function getTeacherAnalytics(
  userId: string,
  query: TeacherAnalyticsQuery = {},
): Promise<TeacherAnalyticsResult> {
  const scope = await requireTeacherLabScope(userId);
  const labId = scope.lab.id;
  const assignments = await prisma.assignment.findMany({
    where: {
      labId,
      ...(query.assignmentId
        ? { id: query.assignmentId }
        : { status: { in: ["PUBLISHED", "ARCHIVED"] } }),
    },
    orderBy: [{ dueAt: "desc" }, { title: "asc" }],
    select: {
      id: true,
      title: true,
      status: true,
      dueAt: true,
      allowLateSubmission: true,
      latePenaltyPercent: true,
      batches: { select: { batchId: true } },
      questions: {
        orderBy: { order: "asc" },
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
  });
  if (query.assignmentId && assignments.length === 0) {
    throw new NotFoundError("Assignment not found.");
  }

  const [labBatchRows, enrollments] = await Promise.all([
    prisma.labBatch.findMany({
      where: { labId },
      orderBy: { batch: { code: "asc" } },
      select: { batch: { select: { id: true, code: true, name: true } } },
    }),
    prisma.labEnrollment.findMany({
      where: { labId, status: "ACTIVE" },
      select: {
        studentId: true,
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
    }),
  ]);

  const now = new Date();
  const leaderboardConfig = await getLeaderboardConfiguration();
  const labActivitySubmissions = await prisma.submission.findMany({
    where: {
      isRunOnly: false,
      OR: [
        { assignmentQuestion: { assignment: { labId } } },
        { labId },
      ],
    },
    select: {
      studentId: true,
      status: true,
      submittedAt: true,
    },
  });
  const batchMap = new Map<string, { id: string; code: string; name: string }>();
  for (const row of labBatchRows) batchMap.set(row.batch.id, row.batch);
  const batches = [...batchMap.values()];

  const studentMap = new Map<string, AnalyticsStudent>();
  for (const enrollment of enrollments) {
    const existing = studentMap.get(enrollment.studentId);
    if (existing) {
      existing.batchIds.add(enrollment.batchId);
      continue;
    }
    studentMap.set(enrollment.studentId, {
      id: enrollment.student.id,
      studentId: enrollment.student.studentId,
      rollNumber: enrollment.student.rollNumber,
      name: enrollment.student.user.name,
      batchIds: new Set([enrollment.batchId]),
    });
  }
  const students = [...studentMap.values()];

  const assignmentIds = assignments.map((assignment) => assignment.id);
  const [submissions, grades] =
    assignmentIds.length > 0
      ? await Promise.all([
          prisma.submission.findMany({
            where: {
              isRunOnly: false,
              assignmentQuestion: { assignmentId: { in: assignmentIds } },
            },
            select: {
              id: true,
              studentId: true,
              assignmentQuestionId: true,
              status: true,
              submittedAt: true,
              assignmentQuestion: { select: { assignmentId: true } },
            },
          }),
          prisma.assignmentGrade.findMany({
            where: { assignmentId: { in: assignmentIds } },
            select: {
              id: true,
              assignmentId: true,
              studentId: true,
              status: true,
              autoScore: true,
              finalScore: true,
              questionGrades: {
                select: {
                  assignmentQuestionId: true,
                  autoScore: true,
                  finalScore: true,
                  acceptedSubmissionId: true,
                },
              },
            },
          }),
        ])
      : [[], []];

  const assignmentRows: TeacherAnalyticsResult["assignments"] = [];
  let totalAssigned = 0;
  let totalCompleted = 0;
  let totalSubmissions = 0;
  let totalAcceptedSubmissions = 0;
  let totalGraded = 0;
  let totalPendingEvaluation = 0;
  let percentageSampleSum = 0;
  let percentageSampleCount = 0;

  for (const assignment of assignments) {
    const targetBatches = new Set(assignment.batches.map((entry) => entry.batchId));
    const assignedStudents = students.filter(
      (student) =>
        targetBatches.size === 0 ||
        [...student.batchIds].some((batchId) => targetBatches.has(batchId)),
    );
    const assignedIds = new Set(assignedStudents.map((student) => student.id));
    const assignmentSubmissions = submissions.filter(
      (submission) =>
        submission.assignmentQuestion?.assignmentId === assignment.id &&
        assignedIds.has(submission.studentId),
    );
    const assignmentGrades = grades.filter(
      (grade) =>
        grade.assignmentId === assignment.id && assignedIds.has(grade.studentId),
    );
    const totalPoints = assignment.questions.reduce(
      (sum, question) => sum + question.points,
      0,
    );
    const acceptedCount = assignmentSubmissions.filter(
      (submission) => submission.status === "ACCEPTED",
    ).length;
    const questionIds = assignment.questions.map((question) => question.id);
    const completion = completionStats(assignedIds, assignmentGrades, questionIds);
    const markStats = computeMarkStats(assignmentGrades, totalPoints);

    const targetBatchList =
      targetBatches.size === 0
        ? batches
        : batches.filter((batch) => targetBatches.has(batch.id));
    const batchRows = targetBatchList.map((batch) => {
      const batchStudents = assignedStudents.filter((student) =>
        student.batchIds.has(batch.id),
      );
      const batchIds = new Set(batchStudents.map((student) => student.id));
      const batchSubmissions = assignmentSubmissions.filter((submission) =>
        batchIds.has(submission.studentId),
      );
      const batchGrades = assignmentGrades.filter((grade) =>
        batchIds.has(grade.studentId),
      );
      const batchCompletion = completionStats(
        batchIds,
        batchGrades,
        questionIds,
      );
      const batchMarks = computeMarkStats(batchGrades, totalPoints);
      return {
        batch,
        assignedStudents: batchIds.size,
        submittedStudents: new Set(
          batchSubmissions.map((submission) => submission.studentId),
        ).size,
        completedStudents: batchCompletion.completedStudents,
        completionRate: batchCompletion.completionRate,
        ...batchMarks,
      };
    });

    const questionRows = assignment.questions.map((question) => {
      const questionSubmissions = assignmentSubmissions.filter(
        (submission) => submission.assignmentQuestionId === question.id,
      );
      const accepted = questionSubmissions.filter(
        (submission) => submission.status === "ACCEPTED",
      );
      const questionGradeRows = assignmentGrades.flatMap((grade) =>
        grade.questionGrades.filter(
          (entry) => entry.assignmentQuestionId === question.id,
        ),
      );
      const creditedStudents = new Set(
        assignmentGrades
          .filter((grade) =>
            grade.questionGrades.some(
              (entry) =>
                entry.assignmentQuestionId === question.id &&
                entry.acceptedSubmissionId !== null,
            ),
          )
          .map((grade) => grade.studentId),
      );
      const acceptedStudents = new Set(
        accepted.map((submission) => submission.studentId),
      );
      return {
        assignmentQuestionId: question.id,
        order: question.order,
        points: question.points,
        problem: question.problem,
        submissionCount: questionSubmissions.length,
        acceptedSubmissionCount: accepted.length,
        acceptedRate: acceptedRate(accepted.length, questionSubmissions.length),
        acceptedStudentCount: acceptedStudents.size,
        creditedStudentCount: creditedStudents.size,
        gradedStudents: questionGradeRows.length,
        averageAutoScore:
          questionGradeRows.length > 0
            ? roundPercent(
                questionGradeRows.reduce(
                  (sum, entry) => sum + entry.autoScore,
                  0,
                ) / questionGradeRows.length,
              )
            : null,
        averageFinalScore:
          questionGradeRows.length > 0
            ? roundPercent(
                questionGradeRows.reduce(
                  (sum, entry) => sum + entry.finalScore,
                  0,
                ) / questionGradeRows.length,
              )
            : null,
      };
    });

    totalAssigned += assignedIds.size;
    totalCompleted += completion.completedStudents;
    totalSubmissions += assignmentSubmissions.length;
    totalAcceptedSubmissions += acceptedCount;
    totalGraded += markStats.gradedStudents;
    totalPendingEvaluation += assignmentGrades.filter(
      (grade) => grade.status === "NEEDS_REVIEW" || grade.status === "PENDING",
    ).length;
    for (const grade of assignmentGrades) {
      if (
        grade.status !== "PENDING" ||
        grade.autoScore > 0 ||
        grade.finalScore > 0 ||
        grade.questionGrades.some(
          (entry) => entry.acceptedSubmissionId !== null,
        )
      ) {
        percentageSampleSum += gradePercentage(grade.finalScore, totalPoints);
        percentageSampleCount += 1;
      }
    }

    assignmentRows.push({
      id: assignment.id,
      title: assignment.title,
      status: assignment.status,
      dueAt: assignment.dueAt,
      allowLateSubmission: assignment.allowLateSubmission,
      latePenaltyPercent: assignment.latePenaltyPercent,
      totalPoints,
      questionCount: assignment.questions.length,
      assignedStudents: assignedIds.size,
      submissionCount: assignmentSubmissions.length,
      acceptedSubmissionCount: acceptedCount,
      acceptedRate: acceptedRate(acceptedCount, assignmentSubmissions.length),
      completedStudents: completion.completedStudents,
      completionRate: completion.completionRate,
      ...markStats,
      batches: batchRows,
      questions: questionRows,
    });
  }

  const summarizeWindow = (window: PeriodWindow): TeacherActivityWindow => {
    const inWindow = labActivitySubmissions.filter((submission) =>
      isWithinPeriod(submission.submittedAt, window),
    );
    const accepted = inWindow.filter(
      (submission) => submission.status === "ACCEPTED",
    ).length;
    return {
      periodKey: window.periodKey,
      start: window.start ?? now,
      end: window.end ?? now,
      submissions: inWindow.length,
      accepted,
      activeStudents: new Set(inWindow.map((entry) => entry.studentId)).size,
      acceptanceRate: acceptedRate(accepted, inWindow.length),
    };
  };
  const weeklyActivity = summarizeWindow(
    resolvePeriodWindow("WEEKLY", now, leaderboardConfig.timeZone),
  );
  const monthlyActivity = summarizeWindow(
    resolvePeriodWindow("MONTHLY", now, leaderboardConfig.timeZone),
  );
  const todayKey = localDateKey(now, leaderboardConfig.timeZone);
  const trendKeys = Array.from({ length: 30 }, (_, index) =>
    addDaysToLocalDateKey(todayKey, index - 29),
  );
  const trendBuckets = new Map(
    trendKeys.map((date) => [date, { submissions: 0, accepted: 0 }]),
  );
  for (const submission of labActivitySubmissions) {
    const key = localDateKey(
      submission.submittedAt,
      leaderboardConfig.timeZone,
    );
    const bucket = trendBuckets.get(key);
    if (!bucket) continue;
    bucket.submissions += 1;
    if (submission.status === "ACCEPTED") bucket.accepted += 1;
  }
  const submissionTrends = trendKeys.map((date) => ({
    date,
    ...(trendBuckets.get(date) ?? { submissions: 0, accepted: 0 }),
  }));

  const [allTimeRankings, weeklyRankings, monthlyRankings] = await Promise.all([
    getTeacherLeaderboard(
      userId,
      { scope: "LAB", period: "ALL_TIME", limit: 25 },
      { now },
    ),
    getTeacherLeaderboard(
      userId,
      { scope: "LAB", period: "WEEKLY", limit: 25 },
      { now },
    ),
    getTeacherLeaderboard(
      userId,
      { scope: "LAB", period: "MONTHLY", limit: 25 },
      { now },
    ),
  ]);

  return {
    lab: scope.lab,
    generatedAt: new Date(),
    selectedAssignmentId: query.assignmentId ?? null,
    summary: {
      activeStudents: students.length,
      assignedStudentAssignments: totalAssigned,
      completedStudents: totalCompleted,
      completionRate: acceptedRate(totalCompleted, totalAssigned),
      submissionCount: totalSubmissions,
      acceptedSubmissionCount: totalAcceptedSubmissions,
      acceptedRate: acceptedRate(totalAcceptedSubmissions, totalSubmissions),
      gradedStudents: totalGraded,
      averagePercentage:
        percentageSampleCount > 0
          ? roundPercent(percentageSampleSum / percentageSampleCount)
          : null,
      pendingEvaluation: totalPendingEvaluation,
    },
    assignments: assignmentRows,
    activity: {
      timeZone: leaderboardConfig.timeZone,
      weekly: weeklyActivity,
      monthly: monthlyActivity,
    },
    submissionTrends,
    rankings: {
      allTime: allTimeRankings,
      weekly: weeklyRankings,
      monthly: monthlyRankings,
    },
  };
}

/** Lightweight metric helper for the teacher dashboard workspace card. */
export async function getTeacherLabSubmissionMetrics(labId: string) {
  const [assignments, enrollments] = await Promise.all([
    prisma.assignment.findMany({
      where: { labId, status: "PUBLISHED" },
      select: {
        id: true,
        batches: { select: { batchId: true } },
        questions: { select: { id: true, points: true } },
      },
    }),
    prisma.labEnrollment.findMany({
      where: { labId, status: "ACTIVE" },
      select: { studentId: true, batchId: true },
    }),
  ]);
  if (assignments.length === 0) {
    return {
      available: true,
      pendingEvaluation: 0,
      completionRate: 0,
      averagePerformance: null as number | null,
    };
  }
  const studentBatches = new Map<string, Set<string>>();
  for (const enrollment of enrollments) {
    const set = studentBatches.get(enrollment.studentId) ?? new Set<string>();
    set.add(enrollment.batchId);
    studentBatches.set(enrollment.studentId, set);
  }
  const assignmentIds = assignments.map((assignment) => assignment.id);
  const grades = await prisma.assignmentGrade.findMany({
    where: { assignmentId: { in: assignmentIds } },
    select: {
      assignmentId: true,
      studentId: true,
      status: true,
      autoScore: true,
      finalScore: true,
      questionGrades: {
        select: {
          assignmentQuestionId: true,
          acceptedSubmissionId: true,
        },
      },
    },
  });
  const gradeByKey = new Map(
    grades.map((grade) => [`${grade.assignmentId}:${grade.studentId}`, grade]),
  );
  let assignedPairs = 0;
  let completedPairs = 0;
  for (const assignment of assignments) {
    const targetBatches = new Set(
      assignment.batches.map((entry) => entry.batchId),
    );
    const assignedStudentIds = [...studentBatches.entries()]
      .filter(
        ([, batches]) =>
          targetBatches.size === 0 ||
          [...batches].some((batchId) => targetBatches.has(batchId)),
      )
      .map(([studentId]) => studentId);
    assignedPairs += assignedStudentIds.length;
    if (assignment.questions.length === 0) continue;
    for (const studentId of assignedStudentIds) {
      const grade = gradeByKey.get(`${assignment.id}:${studentId}`);
      if (!grade) continue;
      const credited = new Set(
        grade.questionGrades
          .filter((entry) => entry.acceptedSubmissionId !== null)
          .map((entry) => entry.assignmentQuestionId),
      );
      if (assignment.questions.every((question) => credited.has(question.id))) {
        completedPairs += 1;
      }
    }
  }
  const assignmentTotalById = new Map(
    assignments.map((assignment) => [
      assignment.id,
      assignment.questions.reduce((sum, question) => sum + question.points, 0),
    ]),
  );
  const graded = grades.filter(
    (grade) =>
      grade.status === "AUTO_GRADED" ||
      grade.status === "REVIEWED" ||
      grade.status === "NEEDS_REVIEW",
  );
  const percentageSum = graded.reduce((sum, grade) => {
    const total = assignmentTotalById.get(grade.assignmentId) ?? 0;
    return sum + gradePercentage(grade.finalScore, total);
  }, 0);
  return {
    available: true,
    pendingEvaluation: grades.filter(
      (grade) => grade.status === "NEEDS_REVIEW" || grade.status === "PENDING",
    ).length,
    completionRate: acceptedRate(completedPairs, assignedPairs),
    averagePerformance:
      graded.length > 0 ? roundPercent(percentageSum / graded.length) : null,
  };
}
