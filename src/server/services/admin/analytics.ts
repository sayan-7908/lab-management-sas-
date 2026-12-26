import type {
  EnrollmentStatus,
  Role,
  UserStatus,
} from "@prisma/client";
import { roundPercent } from "@/lib/grading";
import {
  addDaysToLocalDateKey,
  localDateKey,
  resolvePeriodWindow,
  zonedDateTimeToUtc,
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

  // Large tables are aggregated in PostgreSQL instead of being streamed into
  // Node. Prisma's nested relation loader also issues a second query with a
  // huge `IN` list for to-many relations, which is seconds slower at 100k+ rows.
  const [
    runOnlySubmissions,
    studentRows,
    activeEnrollmentRows,
    assignmentRows,
    leaderboardConfig,
  ] = await Promise.all([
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
    getLeaderboardConfiguration(),
  ]);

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
  const weeklyStart = weeklyWindow.start ?? new Date(0);
  const weeklyEnd = weeklyWindow.end ?? new Date(8.64e15);
  const monthlyStart = monthlyWindow.start ?? new Date(0);
  const monthlyEnd = monthlyWindow.end ?? new Date(8.64e15);

  const todayKey = localDateKey(now, leaderboardConfig.timeZone);
  const trendKeys = Array.from({ length: 30 }, (_, index) =>
    addDaysToLocalDateKey(todayKey, index - 29),
  );
  const [trendStartYear, trendStartMonth, trendStartDay] = trendKeys[0]!
    .split("-")
    .map(Number);
  const trendStart = zonedDateTimeToUtc(
    trendStartYear!,
    trendStartMonth!,
    trendStartDay!,
    0,
    0,
    0,
    0,
    leaderboardConfig.timeZone,
  );
  const [todayYear, todayMonth, todayDay] = todayKey.split("-").map(Number);
  const nextDay = new Date(
    Date.UTC(todayYear!, todayMonth! - 1, todayDay! + 1),
  );
  const trendEnd = zonedDateTimeToUtc(
    nextDay.getUTCFullYear(),
    nextDay.getUTCMonth() + 1,
    nextDay.getUTCDate(),
    0,
    0,
    0,
    0,
    leaderboardConfig.timeZone,
  );

  const [
    submissionSummaryRows,
    trendRows,
    labSubmissionRows,
    departmentSubmissionRows,
    completedGradeRows,
    labGradeStatsRows,
    departmentGradeStatsRows,
  ] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        total: number;
        accepted: number;
        pending: number;
        lastSubmittedAt: Date | null;
        weeklySubmissions: number;
        weeklyAccepted: number;
        weeklyActiveStudents: number;
        monthlySubmissions: number;
        monthlyAccepted: number;
        monthlyActiveStudents: number;
      }>
    >`
      SELECT
        count(*)::int AS "total",
        count(*) FILTER (WHERE status = 'ACCEPTED')::int AS "accepted",
        count(*) FILTER (WHERE status IN ('PENDING', 'RUNNING'))::int AS "pending",
        max("submittedAt") AS "lastSubmittedAt",
        count(*) FILTER (
          WHERE "submittedAt" >= ${weeklyStart} AND "submittedAt" < ${weeklyEnd}
        )::int AS "weeklySubmissions",
        count(*) FILTER (
          WHERE "submittedAt" >= ${weeklyStart} AND "submittedAt" < ${weeklyEnd}
            AND status = 'ACCEPTED'
        )::int AS "weeklyAccepted",
        count(DISTINCT "studentId") FILTER (
          WHERE "submittedAt" >= ${weeklyStart} AND "submittedAt" < ${weeklyEnd}
        )::int AS "weeklyActiveStudents",
        count(*) FILTER (
          WHERE "submittedAt" >= ${monthlyStart} AND "submittedAt" < ${monthlyEnd}
        )::int AS "monthlySubmissions",
        count(*) FILTER (
          WHERE "submittedAt" >= ${monthlyStart} AND "submittedAt" < ${monthlyEnd}
            AND status = 'ACCEPTED'
        )::int AS "monthlyAccepted",
        count(DISTINCT "studentId") FILTER (
          WHERE "submittedAt" >= ${monthlyStart} AND "submittedAt" < ${monthlyEnd}
        )::int AS "monthlyActiveStudents"
      FROM "Submission"
      WHERE "isRunOnly" = false
    `,
    prisma.$queryRaw<
      Array<{ date: string; submissions: number; accepted: number }>
    >`
      SELECT
        to_char(
          ("submittedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${leaderboardConfig.timeZone},
          'YYYY-MM-DD'
        ) AS "date",
        count(*)::int AS "submissions",
        count(*) FILTER (WHERE status = 'ACCEPTED')::int AS "accepted"
      FROM "Submission"
      WHERE "isRunOnly" = false
        AND "submittedAt" >= ${trendStart}
        AND "submittedAt" < ${trendEnd}
      GROUP BY 1
    `,
    prisma.$queryRaw<
      Array<{ labId: string | null; submissions: number; accepted: number }>
    >`
      SELECT
        COALESCE(a."labId", s."labId") AS "labId",
        count(*)::int AS "submissions",
        count(*) FILTER (WHERE s.status = 'ACCEPTED')::int AS "accepted"
      FROM "Submission" s
      LEFT JOIN "AssignmentQuestion" aq ON aq.id = s."assignmentQuestionId"
      LEFT JOIN "Assignment" a ON a.id = aq."assignmentId"
      WHERE s."isRunOnly" = false
      GROUP BY 1
    `,
    prisma.$queryRaw<
      Array<{ departmentId: string; submissions: number; accepted: number }>
    >`
      SELECT
        st."departmentId" AS "departmentId",
        count(*)::int AS "submissions",
        count(*) FILTER (WHERE s.status = 'ACCEPTED')::int AS "accepted"
      FROM "Submission" s
      JOIN "Student" st ON st.id = s."studentId"
      JOIN "User" u ON u.id = st."userId"
      WHERE s."isRunOnly" = false AND u."deletedAt" IS NULL
      GROUP BY 1
    `,
    prisma.$queryRaw<Array<{ assignmentId: string; studentId: string }>>`
      SELECT g."assignmentId", g."studentId"
      FROM "AssignmentGrade" g
      JOIN "Assignment" a ON a.id = g."assignmentId"
      JOIN (
        SELECT q."assignmentId", count(*)::int AS question_count
        FROM "AssignmentQuestion" q
        GROUP BY q."assignmentId"
      ) qc ON qc."assignmentId" = g."assignmentId"
      JOIN (
        SELECT qg."assignmentGradeId", count(*)::int AS credited_count
        FROM "QuestionGrade" qg
        JOIN "AssignmentQuestion" q ON q.id = qg."assignmentQuestionId"
        WHERE qg."acceptedSubmissionId" IS NOT NULL
        GROUP BY qg."assignmentGradeId"
      ) credited
        ON credited."assignmentGradeId" = g.id
       AND credited.credited_count = qc.question_count
      WHERE a.status IN ('PUBLISHED', 'ARCHIVED')
    `,
    prisma.$queryRaw<
      Array<{
        labId: string | null;
        gradedCount: number;
        averagePercentage: number | null;
      }>
    >`
      WITH totals AS (
        SELECT q."assignmentId", SUM(q.points)::float8 AS total_marks
        FROM "AssignmentQuestion" q
        GROUP BY q."assignmentId"
      ),
      graded AS (
        SELECT g."assignmentId",
               ROUND((g."finalScore"::float8 / totals.total_marks) * 1000) / 10 AS pct
        FROM "AssignmentGrade" g
        JOIN "Assignment" a ON a.id = g."assignmentId"
        JOIN totals ON totals."assignmentId" = g."assignmentId"
        WHERE a.status IN ('PUBLISHED', 'ARCHIVED')
          AND totals.total_marks > 0
          AND (
            g.status <> 'PENDING'
            OR g."autoScore" > 0
            OR g."finalScore" > 0
            OR EXISTS (
              SELECT 1 FROM "QuestionGrade" qg
              WHERE qg."assignmentGradeId" = g.id
                AND qg."acceptedSubmissionId" IS NOT NULL
            )
          )
      )
      SELECT a."labId" AS "labId",
             count(*)::int AS "gradedCount",
             ROUND(AVG(graded.pct) * 10) / 10 AS "averagePercentage"
      FROM graded
      JOIN "Assignment" a ON a.id = graded."assignmentId"
      GROUP BY a."labId"
    `,
    prisma.$queryRaw<
      Array<{
        departmentId: string;
        gradedCount: number;
        averagePercentage: number | null;
      }>
    >`
      WITH totals AS (
        SELECT q."assignmentId", SUM(q.points)::float8 AS total_marks
        FROM "AssignmentQuestion" q
        GROUP BY q."assignmentId"
      ),
      graded AS (
        SELECT g."studentId",
               ROUND((g."finalScore"::float8 / totals.total_marks) * 1000) / 10 AS pct
        FROM "AssignmentGrade" g
        JOIN "Assignment" a ON a.id = g."assignmentId"
        JOIN "Student" st ON st.id = g."studentId"
        JOIN "User" u ON u.id = st."userId"
        JOIN totals ON totals."assignmentId" = g."assignmentId"
        WHERE a.status IN ('PUBLISHED', 'ARCHIVED')
          AND u."deletedAt" IS NULL
          AND totals.total_marks > 0
          AND (
            g.status <> 'PENDING'
            OR g."autoScore" > 0
            OR g."finalScore" > 0
            OR EXISTS (
              SELECT 1 FROM "QuestionGrade" qg
              WHERE qg."assignmentGradeId" = g.id
                AND qg."acceptedSubmissionId" IS NOT NULL
            )
          )
      )
      SELECT st."departmentId" AS "departmentId",
             count(*)::int AS "gradedCount",
             ROUND(AVG(graded.pct) * 10) / 10 AS "averagePercentage"
      FROM graded
      JOIN "Student" st ON st.id = graded."studentId"
      GROUP BY st."departmentId"
    `,
  ]);

  const submissionSummary = submissionSummaryRows[0] ?? {
    total: 0,
    accepted: 0,
    pending: 0,
    lastSubmittedAt: null,
    weeklySubmissions: 0,
    weeklyAccepted: 0,
    weeklyActiveStudents: 0,
    monthlySubmissions: 0,
    monthlyAccepted: 0,
    monthlyActiveStudents: 0,
  };
  const lastSubmittedAt = submissionSummary.lastSubmittedAt;

  const summarizeWindow = (
    window: PeriodWindow,
    submissions: number,
    accepted: number,
    activeStudents: number,
  ): AdminActivityWindow => ({
    periodKey: window.periodKey,
    start: window.start ?? now,
    end: window.end ?? now,
    submissions,
    accepted,
    activeStudents,
    acceptanceRate: rate(accepted, submissions),
  });
  const weeklyActivity = summarizeWindow(
    weeklyWindow,
    submissionSummary.weeklySubmissions,
    submissionSummary.weeklyAccepted,
    submissionSummary.weeklyActiveStudents,
  );
  const monthlyActivity = summarizeWindow(
    monthlyWindow,
    submissionSummary.monthlySubmissions,
    submissionSummary.monthlyAccepted,
    submissionSummary.monthlyActiveStudents,
  );

  const trendBuckets = new Map(
    trendRows.map((row) => [
      row.date,
      { submissions: row.submissions, accepted: row.accepted },
    ]),
  );
  const submissionTrends = trendKeys.map((date) => ({
    date,
    ...(trendBuckets.get(date) ?? { submissions: 0, accepted: 0 }),
  }));

  const labSubmissionStats = new Map(
    labSubmissionRows
      .filter((row): row is typeof row & { labId: string } => row.labId !== null)
      .map((row) => [
        row.labId,
        { submissions: row.submissions, accepted: row.accepted },
      ]),
  );
  const departmentSubmissionStats = new Map(
    departmentSubmissionRows.map((row) => [
      row.departmentId,
      { submissions: row.submissions, accepted: row.accepted },
    ]),
  );

  const completedGradeKeys = new Set(
    completedGradeRows.map((row) => `${row.assignmentId}:${row.studentId}`),
  );
  const labGradeStats = new Map(
    labGradeStatsRows
      .filter((row): row is typeof row & { labId: string } => row.labId !== null)
      .map((row) => [
        row.labId,
        {
          gradedCount: row.gradedCount,
          averagePercentage: row.averagePercentage,
        },
      ]),
  );
  const departmentGradeStats = new Map(
    departmentGradeStatsRows.map((row) => [
      row.departmentId,
      {
        gradedCount: row.gradedCount,
        averagePercentage: row.averagePercentage,
      },
    ]),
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
          if (completedGradeKeys.has(key)) {
            completedPairs += 1;
          }
        }
      }
      const labSubmissionStatsEntry = labSubmissionStats.get(lab.id) ?? {
        submissions: 0,
        accepted: 0,
      };
      const labSubmissions = labSubmissionStatsEntry.submissions;
      const labAccepted = labSubmissionStatsEntry.accepted;
      const marks = labGradeStats.get(lab.id) ?? {
        gradedCount: 0,
        averagePercentage: null,
      };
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
        submissions: labSubmissions,
        acceptedSubmissions: labAccepted,
        acceptanceRate: rate(labAccepted, labSubmissions),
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
      const departmentSubmissionStatsEntry =
        departmentSubmissionStats.get(department.id) ?? {
          submissions: 0,
          accepted: 0,
        };
      const departmentSubmissions = departmentSubmissionStatsEntry.submissions;
      const departmentAccepted = departmentSubmissionStatsEntry.accepted;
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
            if (completedGradeKeys.has(key)) {
              completedPairs += 1;
            }
          }
        }
      }
      const marks = departmentGradeStats.get(department.id) ?? {
        gradedCount: 0,
        averagePercentage: null,
      };
      return {
        id: department.id,
        code: department.code,
        name: department.name,
        students: departmentStudentIds.size,
        activeEnrollments,
        submissions: departmentSubmissions,
        acceptedSubmissions: departmentAccepted,
        acceptanceRate: rate(departmentAccepted, departmentSubmissions),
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
      total: submissionSummary.total,
      accepted: submissionSummary.accepted,
      pending: submissionSummary.pending,
      runOnly: runOnlySubmissions,
      acceptanceRate: rate(
        submissionSummary.accepted,
        submissionSummary.total,
      ),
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
