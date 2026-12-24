import type {
  EnrollmentStatus,
  GradeStatus,
  Role,
  UserStatus,
} from "@prisma/client";
import { gradePercentage, roundPercent } from "@/lib/grading";
import {
  addDaysToLocalDateKey,
  isWithinPeriod,
  localDateKey,
  resolvePeriodWindow,
  type PeriodWindow,
} from "@/lib/leaderboard";
import { prisma } from "@/server/db/prisma";
import {
  getAdminLeaderboard,
  getLeaderboardConfiguration,
  type LeaderboardView,
} from "@/server/services/leaderboards";

export interface AccountStatusSummary {
  total: number;
  active: number;
  inactive: number;
  suspended: number;
}

export interface AdminActivityWindow {
  periodKey: string;
  start: Date;
  end: Date;
  submissions: number;
  accepted: number;
  activeStudents: number;
  acceptanceRate: number;
}

export interface AdminAnalyticsData {
  accounts: {
    students: AccountStatusSummary;
    teachers: AccountStatusSummary;
  };
  academics: {
    departments: number;
    activeDepartments: number;
    sessions: number;
    activeSession: { id: string; name: string } | null;
    semesters: number;
    batches: number;
    courses: number;
    activeCourses: number;
  };
  labs: {
    total: number;
    draft: number;
    active: number;
    archived: number;
    assignedActive: number;
    activeEnrollments: number;
    enrollmentsByStatus: Record<EnrollmentStatus, number>;
    scheduleCount: number;
    labBatchCount: number;
  };
  announcements: {
    total: number;
    active: number;
  };
  departmentSummaries: Array<{
    id: string;
    code: string;
    name: string;
    isActive: boolean;
    students: number;
    teachers: number;
    batches: number;
    courses: number;
  }>;
  labSummaries: Array<{
    id: string;
    code: string;
    name: string;
    roomNumber: string;
    capacity: number;
    status: "DRAFT" | "ACTIVE" | "ARCHIVED";
    teacher: { id: string; name: string; teacherId: string } | null;
    activeEnrollments: number;
    totalEnrollments: number;
    batches: number;
    schedules: number;
    utilizationPercent: number;
  }>;
  submissions: {
    available: true;
    total: number;
    accepted: number;
    pending: number;
    runOnly: number;
    acceptanceRate: number;
    lastSubmittedAt: Date | null;
  };
  activity: {
    timeZone: string;
    weekly: AdminActivityWindow;
    monthly: AdminActivityWindow;
  };
  submissionTrends: Array<{
    date: string;
    submissions: number;
    accepted: number;
  }>;
  departmentPerformance: Array<{
    id: string;
    code: string;
    name: string;
    students: number;
    activeEnrollments: number;
    submissions: number;
    acceptedSubmissions: number;
    acceptanceRate: number;
    assignedPairs: number;
    completedPairs: number;
    completionRate: number;
    gradedCount: number;
    averagePercentage: number | null;
  }>;
  labPerformance: Array<{
    id: string;
    code: string;
    name: string;
    status: "DRAFT" | "ACTIVE" | "ARCHIVED";
    teacher: { id: string; name: string; teacherId: string } | null;
    activeStudents: number;
    totalEnrollments: number;
    assignmentCount: number;
    publishedAssignments: number;
    submissions: number;
    acceptedSubmissions: number;
    acceptanceRate: number;
    assignedPairs: number;
    completedPairs: number;
    completionRate: number;
    gradedCount: number;
    averagePercentage: number | null;
  }>;
  rankings: {
    allTime: LeaderboardView;
    weekly: LeaderboardView;
    monthly: LeaderboardView;
  };
}

function emptyAccountSummary(): AccountStatusSummary {
  return { total: 0, active: 0, inactive: 0, suspended: 0 };
}

function applyStatusCounts(
  target: AccountStatusSummary,
  role: Role,
  status: UserStatus,
  count: number,
) {
  void role;
  target.total += count;
  if (status === "ACTIVE") target.active += count;
  else if (status === "INACTIVE") target.inactive += count;
  else if (status === "SUSPENDED") target.suspended += count;
}

function rate(part: number, total: number): number {
  return total > 0 ? roundPercent((part / total) * 100) : 0;
}

function isGradedRow(grade: {
  status: GradeStatus;
  autoScore: number;
  finalScore: number;
  questionGrades: Array<{ acceptedSubmissionId: string | null }>;
}): boolean {
  return (
    grade.status !== "PENDING" ||
    grade.autoScore > 0 ||
    grade.finalScore > 0 ||
    grade.questionGrades.some((entry) => entry.acceptedSubmissionId !== null)
  );
}

function isCompletedRow(
  grade:
    | {
        questionGrades: Array<{
          assignmentQuestionId: string;
          acceptedSubmissionId: string | null;
        }>;
      }
    | undefined,
  questionIds: string[],
): boolean {
  if (!grade || questionIds.length === 0) return false;
  const credited = new Set(
    grade.questionGrades
      .filter((entry) => entry.acceptedSubmissionId !== null)
      .map((entry) => entry.assignmentQuestionId),
  );
  return questionIds.every((questionId) => credited.has(questionId));
}

export async function getAdminAnalytics(): Promise<AdminAnalyticsData> {
  const now = new Date();
  const [
    accountGroups,
    departments,
    activeDepartments,
    sessions,
    activeSession,
    semesters,
    batches,
    courses,
    activeCourses,
    labGroups,
    assignedActive,
    enrollmentsByStatusGroups,
    scheduleCount,
    labBatchCount,
    announcementTotal,
    activeAnnouncements,
    departmentRows,
    labRows,
    labEnrollmentGroups,
  ] = await Promise.all([
    prisma.user.groupBy({
      by: ["role", "status"],
      where: { deletedAt: null, role: { in: ["STUDENT", "TEACHER"] } },
      _count: { _all: true },
    }),
    prisma.department.count(),
    prisma.department.count({ where: { isActive: true } }),
    prisma.academicSession.count(),
    prisma.academicSession.findFirst({
      where: { isActive: true },
      select: { id: true, name: true },
    }),
    prisma.semester.count(),
    prisma.batch.count(),
    prisma.course.count(),
    prisma.course.count({ where: { isActive: true } }),
    prisma.lab.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.teacherLabAssignment.count({
      where: { unassignedAt: null, lab: { status: "ACTIVE" } },
    }),
    prisma.labEnrollment.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    prisma.labSchedule.count(),
    prisma.labBatch.count(),
    prisma.announcement.count(),
    prisma.announcement.count({
      where: {
        publishedAt: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    }),
    prisma.department.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        isActive: true,
        _count: {
          select: { students: true, teachers: true, batches: true, courses: true },
        },
      },
    }),
    prisma.lab.findMany({
      orderBy: [{ status: "asc" }, { name: "asc" }],
      select: {
        id: true,
        code: true,
        name: true,
        roomNumber: true,
        capacity: true,
        status: true,
        teacherAssignments: {
          where: { unassignedAt: null },
          take: 1,
          select: {
            teacher: {
              select: {
                id: true,
                teacherId: true,
                user: { select: { name: true } },
              },
            },
          },
        },
        _count: {
          select: { batches: true, schedules: true },
        },
      },
    }),
    prisma.labEnrollment.groupBy({
      by: ["labId", "status"],
      _count: { _all: true },
    }),
  ]);

  const students = emptyAccountSummary();
  const teachers = emptyAccountSummary();
  for (const group of accountGroups) {
    const target = group.role === "STUDENT" ? students : teachers;
    applyStatusCounts(target, group.role, group.status, group._count._all);
  }

  const labCounts = { DRAFT: 0, ACTIVE: 0, ARCHIVED: 0 };
  for (const group of labGroups) {
    labCounts[group.status] = group._count._all;
  }

  const enrollmentsByStatus: Record<EnrollmentStatus, number> = {
    ACTIVE: 0,
    DROPPED: 0,
    COMPLETED: 0,
  };
  for (const group of enrollmentsByStatusGroups) {
    enrollmentsByStatus[group.status] = group._count._all;
  }

  const enrollmentByLab = new Map<
    string,
    { active: number; total: number }
  >();
  for (const group of labEnrollmentGroups) {
    const entry = enrollmentByLab.get(group.labId) ?? { active: 0, total: 0 };
    entry.total += group._count._all;
    if (group.status === "ACTIVE") entry.active += group._count._all;
    enrollmentByLab.set(group.labId, entry);
  }

  const [
    submissionRows,
    runOnlySubmissions,
    studentRows,
    activeEnrollmentRows,
    assignmentRows,
    gradeRows,
    leaderboardConfig,
  ] = await Promise.all([
    prisma.submission.findMany({
      where: { isRunOnly: false },
      select: {
        id: true,
        studentId: true,
        status: true,
        submittedAt: true,
        labId: true,
        assignmentQuestion: {
          select: {
            assignmentId: true,
            assignment: { select: { labId: true } },
          },
        },
      },
    }),
    prisma.submission.count({ where: { isRunOnly: true } }),
    prisma.student.findMany({
      where: { user: { deletedAt: null } },
      select: { id: true, departmentId: true, batchId: true },
    }),
    prisma.labEnrollment.findMany({
      where: { status: "ACTIVE" },
      select: { labId: true, studentId: true, batchId: true },
    }),
    prisma.assignment.findMany({
      where: { status: { in: ["PUBLISHED", "ARCHIVED"] } },
      select: {
        id: true,
        labId: true,
        title: true,
        status: true,
        dueAt: true,
        batches: { select: { batchId: true } },
        questions: { select: { id: true, points: true } },
      },
    }),
    prisma.assignmentGrade.findMany({
      where: { assignment: { status: { in: ["PUBLISHED", "ARCHIVED"] } } },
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
    }),
    getLeaderboardConfiguration(),
  ]);

  const acceptedSubmissions = submissionRows.filter(
    (submission) => submission.status === "ACCEPTED",
  );
  const lastSubmittedAt = submissionRows.reduce<Date | null>(
    (latest, submission) =>
      !latest || submission.submittedAt > latest
        ? submission.submittedAt
        : latest,
    null,
  );
  const pendingSubmissions = submissionRows.filter(
    (submission) =>
      submission.status === "PENDING" || submission.status === "RUNNING",
  ).length;

  const summarizeWindow = (window: PeriodWindow): AdminActivityWindow => {
    const inWindow = submissionRows.filter((submission) =>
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
      acceptanceRate: rate(accepted, inWindow.length),
    };
  };
  const weeklyWindow = resolvePeriodWindow(
    "WEEKLY",
    now,
    leaderboardConfig.timeZone,
  );
  const monthlyWindow = resolvePeriodWindow(
    "MONTHLY",
    now,
    leaderboardConfig.timeZone,
  );
  const weeklyActivity = summarizeWindow(weeklyWindow);
  const monthlyActivity = summarizeWindow(monthlyWindow);

  const todayKey = localDateKey(now, leaderboardConfig.timeZone);
  const trendKeys = Array.from({ length: 30 }, (_, index) =>
    addDaysToLocalDateKey(todayKey, index - 29),
  );
  const trendBuckets = new Map(
    trendKeys.map((date) => [date, { submissions: 0, accepted: 0 }]),
  );
  for (const submission of submissionRows) {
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

  const assignmentById = new Map(
    assignmentRows.map((assignment) => [assignment.id, assignment]),
  );
  const assignmentTotalMarks = new Map(
    assignmentRows.map((assignment) => [
      assignment.id,
      assignment.questions.reduce((sum, question) => sum + question.points, 0),
    ]),
  );
  const gradeByKey = new Map(
    gradeRows.map((grade) => [`${grade.assignmentId}:${grade.studentId}`, grade]),
  );
  const assignmentsByLab = new Map<
    string,
    typeof assignmentRows
  >();
  for (const assignment of assignmentRows) {
    const list = assignmentsByLab.get(assignment.labId) ?? [];
    list.push(assignment);
    assignmentsByLab.set(assignment.labId, list);
  }
  const enrollmentsByLab = new Map<
    string,
    Array<{ studentId: string; batchId: string }>
  >();
  for (const enrollment of activeEnrollmentRows) {
    const list = enrollmentsByLab.get(enrollment.labId) ?? [];
    list.push({
      studentId: enrollment.studentId,
      batchId: enrollment.batchId,
    });
    enrollmentsByLab.set(enrollment.labId, list);
  }
  const enrollmentsByStudent = new Map<
    string,
    Array<{ labId: string; batchId: string }>
  >();
  for (const enrollment of activeEnrollmentRows) {
    const list = enrollmentsByStudent.get(enrollment.studentId) ?? [];
    list.push({ labId: enrollment.labId, batchId: enrollment.batchId });
    enrollmentsByStudent.set(enrollment.studentId, list);
  }

  const gradeStats = (
    predicate: (grade: (typeof gradeRows)[number]) => boolean,
  ): { gradedCount: number; averagePercentage: number | null } => {
    let count = 0;
    let percentageSum = 0;
    for (const grade of gradeRows) {
      if (!predicate(grade) || !isGradedRow(grade)) continue;
      const total = assignmentTotalMarks.get(grade.assignmentId) ?? 0;
      if (total <= 0) continue;
      percentageSum += gradePercentage(grade.finalScore, total);
      count += 1;
    }
    return {
      gradedCount: count,
      averagePercentage: count > 0 ? roundPercent(percentageSum / count) : null,
    };
  };

  const labPerformance: AdminAnalyticsData["labPerformance"] = labRows.map(
    (lab) => {
      const labAssignments = assignmentsByLab.get(lab.id) ?? [];
      const labEnrollmentRows = enrollmentsByLab.get(lab.id) ?? [];
      const activeStudentIds = new Set(
        labEnrollmentRows.map((entry) => entry.studentId),
      );
      let assignedPairs = 0;
      let completedPairs = 0;
      const assignedPairKeys = new Set<string>();
      for (const assignment of labAssignments) {
        const questionIds = assignment.questions.map((question) => question.id);
        if (questionIds.length === 0) continue;
        const targetBatches = new Set(
          assignment.batches.map((entry) => entry.batchId),
        );
        const targetStudentIds = new Set(
          labEnrollmentRows
            .filter(
              (entry) =>
                targetBatches.size === 0 || targetBatches.has(entry.batchId),
            )
            .map((entry) => entry.studentId),
        );
        for (const studentId of targetStudentIds) {
          const key = `${assignment.id}:${studentId}`;
          if (assignedPairKeys.has(key)) continue;
          assignedPairKeys.add(key);
          assignedPairs += 1;
          if (
            isCompletedRow(
              gradeByKey.get(key),
              questionIds,
            )
          ) {
            completedPairs += 1;
          }
        }
      }
      const labSubmissions = submissionRows.filter((submission) => {
        const effectiveLabId =
          submission.assignmentQuestion?.assignment.labId ??
          submission.labId ??
          null;
        return effectiveLabId === lab.id;
      });
      const labAccepted = labSubmissions.filter(
        (submission) => submission.status === "ACCEPTED",
      ).length;
      const marks = gradeStats((grade) => {
        const assignment = assignmentById.get(grade.assignmentId);
        return assignment?.labId === lab.id;
      });
      const assignment = lab.teacherAssignments[0];
      const counts = enrollmentByLab.get(lab.id) ?? { active: 0, total: 0 };
      return {
        id: lab.id,
        code: lab.code,
        name: lab.name,
        status: lab.status,
        teacher: assignment
          ? {
              id: assignment.teacher.id,
              name: assignment.teacher.user.name,
              teacherId: assignment.teacher.teacherId,
            }
          : null,
        activeStudents: activeStudentIds.size,
        totalEnrollments: counts.total,
        assignmentCount: labAssignments.length,
        publishedAssignments: labAssignments.filter(
          (entry) => entry.status === "PUBLISHED",
        ).length,
        submissions: labSubmissions.length,
        acceptedSubmissions: labAccepted,
        acceptanceRate: rate(labAccepted, labSubmissions.length),
        assignedPairs,
        completedPairs,
        completionRate: rate(completedPairs, assignedPairs),
        ...marks,
      };
    },
  );

  const departmentPerformance: AdminAnalyticsData["departmentPerformance"] =
    departmentRows.map((department) => {
      const departmentStudentIds = new Set(
        studentRows
          .filter((student) => student.departmentId === department.id)
          .map((student) => student.id),
      );
      const departmentSubmissions = submissionRows.filter((submission) =>
        departmentStudentIds.has(submission.studentId),
      );
      const departmentAccepted = departmentSubmissions.filter(
        (submission) => submission.status === "ACCEPTED",
      ).length;
      let activeEnrollments = 0;
      let assignedPairs = 0;
      let completedPairs = 0;
      const assignedPairKeys = new Set<string>();
      for (const studentId of departmentStudentIds) {
        const studentEnrollments =
          enrollmentsByStudent.get(studentId) ?? [];
        activeEnrollments += studentEnrollments.length;
        for (const enrollment of studentEnrollments) {
          const labAssignments = assignmentsByLab.get(enrollment.labId) ?? [];
          for (const assignment of labAssignments) {
            const questionIds = assignment.questions.map(
              (question) => question.id,
            );
            if (questionIds.length === 0) continue;
            const targetBatches = new Set(
              assignment.batches.map((entry) => entry.batchId),
            );
            if (
              targetBatches.size > 0 &&
              !targetBatches.has(enrollment.batchId)
            ) {
              continue;
            }
            const key = `${assignment.id}:${studentId}`;
            if (assignedPairKeys.has(key)) continue;
            assignedPairKeys.add(key);
            assignedPairs += 1;
            if (isCompletedRow(gradeByKey.get(key), questionIds)) {
              completedPairs += 1;
            }
          }
        }
      }
      const marks = gradeStats((grade) =>
        departmentStudentIds.has(grade.studentId),
      );
      return {
        id: department.id,
        code: department.code,
        name: department.name,
        students: departmentStudentIds.size,
        activeEnrollments,
        submissions: departmentSubmissions.length,
        acceptedSubmissions: departmentAccepted,
        acceptanceRate: rate(
          departmentAccepted,
          departmentSubmissions.length,
        ),
        assignedPairs,
        completedPairs,
        completionRate: rate(completedPairs, assignedPairs),
        ...marks,
      };
    });

  const [allTimeRankings, weeklyRankings, monthlyRankings] = await Promise.all([
    getAdminLeaderboard(
      { scope: "COLLEGE", period: "ALL_TIME", limit: 10 },
      { now },
    ),
    getAdminLeaderboard(
      { scope: "COLLEGE", period: "WEEKLY", limit: 10 },
      { now },
    ),
    getAdminLeaderboard(
      { scope: "COLLEGE", period: "MONTHLY", limit: 10 },
      { now },
    ),
  ]);

  return {
    accounts: { students, teachers },
    academics: {
      departments,
      activeDepartments,
      sessions,
      activeSession,
      semesters,
      batches,
      courses,
      activeCourses,
    },
    labs: {
      total: labCounts.DRAFT + labCounts.ACTIVE + labCounts.ARCHIVED,
      draft: labCounts.DRAFT,
      active: labCounts.ACTIVE,
      archived: labCounts.ARCHIVED,
      assignedActive,
      activeEnrollments: enrollmentsByStatus.ACTIVE,
      enrollmentsByStatus,
      scheduleCount,
      labBatchCount,
    },
    announcements: {
      total: announcementTotal,
      active: activeAnnouncements,
    },
    departmentSummaries: departmentRows.map((department) => ({
      id: department.id,
      code: department.code,
      name: department.name,
      isActive: department.isActive,
      students: department._count.students,
      teachers: department._count.teachers,
      batches: department._count.batches,
      courses: department._count.courses,
    })),
    labSummaries: labRows.map((lab) => {
      const counts = enrollmentByLab.get(lab.id) ?? { active: 0, total: 0 };
      const assignment = lab.teacherAssignments[0];
      return {
        id: lab.id,
        code: lab.code,
        name: lab.name,
        roomNumber: lab.roomNumber,
        capacity: lab.capacity,
        status: lab.status,
        teacher: assignment
          ? {
              id: assignment.teacher.id,
              name: assignment.teacher.user.name,
              teacherId: assignment.teacher.teacherId,
            }
          : null,
        activeEnrollments: counts.active,
        totalEnrollments: counts.total,
        batches: lab._count.batches,
        schedules: lab._count.schedules,
        utilizationPercent:
          lab.capacity > 0
            ? Math.round((counts.active / lab.capacity) * 100)
            : 0,
      };
    }),
    submissions: {
      available: true,
      total: submissionRows.length,
      accepted: acceptedSubmissions.length,
      pending: pendingSubmissions,
      runOnly: runOnlySubmissions,
      acceptanceRate: rate(acceptedSubmissions.length, submissionRows.length),
      lastSubmittedAt,
    },
    activity: {
      timeZone: leaderboardConfig.timeZone,
      weekly: weeklyActivity,
      monthly: monthlyActivity,
    },
    submissionTrends,
    departmentPerformance,
    labPerformance,
    rankings: {
      allTime: allTimeRankings,
      weekly: weeklyRankings,
      monthly: monthlyRankings,
    },
  };
}
