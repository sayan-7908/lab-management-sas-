import type { Difficulty, SubmissionStatus } from "@prisma/client";
import { NotFoundError, ValidationError } from "@/server/api/errors";
import { COLLEGE_TIMEZONE } from "@/lib/format";
import { SUPPORTED_LANGUAGES } from "@/lib/languages";
import { prisma } from "@/server/db/prisma";
import {
  listTargetedPublishedAssignments,
  resolveStudentAccess,
  resolveTargetedAssignmentForProblem,
  type ResolvedAssignmentContext,
  type StudentAccessContext,
} from "@/server/services/student/access";
import { getStudentDashboardData } from "@/server/services/dashboard";

const DIFFICULTIES: Difficulty[] = ["EASY", "MEDIUM", "HARD"];

export interface StudentProblemSummary {
  id: string;
  slug: string;
  title: string;
  description: string;
  difficulty: Difficulty;
  visibility: "PUBLIC" | "LAB" | "ASSIGNMENT";
  timeLimitMs: number;
  memoryLimitKb: number;
  hiddenTestCount: number;
  progress: {
    status: "ATTEMPTED" | "SOLVED";
    attempts: number;
    acceptedCount: number;
    firstSolvedAt: Date | null;
    lastAttemptedAt: Date;
  } | null;
  assignment: {
    id: string;
    title: string;
    dueAt: Date;
    isOpen: boolean;
    isPastDue: boolean;
  } | null;
  assignments: Array<{
    id: string;
    title: string;
    dueAt: Date;
    isOpen: boolean;
    isPastDue: boolean;
  }>;
}

async function loadAccessibleProblemRows(access: StudentAccessContext) {
  const targetedAssignments = await listTargetedPublishedAssignments(access);
  const assignmentByProblem = new Map<
    string,
    Array<{
      id: string;
      title: string;
      dueAt: Date;
      isOpen: boolean;
      isPastDue: boolean;
    }>
  >();
  const now = new Date();
  for (const assignment of targetedAssignments) {
    for (const question of assignment.questions) {
      const list = assignmentByProblem.get(question.problemId) ?? [];
      list.push({
        id: assignment.id,
        title: assignment.title,
        dueAt: assignment.dueAt,
        isOpen:
          assignment.startAt.getTime() <= now.getTime() &&
          assignment.dueAt.getTime() >= now.getTime(),
        isPastDue: assignment.dueAt.getTime() < now.getTime(),
      });
      assignmentByProblem.set(question.problemId, list);
    }
  }
  const assignmentProblemIds = [...assignmentByProblem.keys()];
  const where =
    assignmentProblemIds.length > 0
      ? {
          status: "PUBLISHED" as const,
          OR: [
            { visibility: "PUBLIC" as const },
            { id: { in: assignmentProblemIds } },
          ],
        }
      : { status: "PUBLISHED" as const, visibility: "PUBLIC" as const };

  const [problems, progressRows] = await Promise.all([
    prisma.problem.findMany({
      where,
      orderBy: [{ title: "asc" }],
      select: {
        id: true,
        slug: true,
        title: true,
        description: true,
        difficulty: true,
        visibility: true,
        timeLimitMs: true,
        memoryLimitKb: true,
        _count: {
          select: {
            testCases: { where: { isHidden: true } },
          },
        },
      },
    }),
    prisma.studentProgress.findMany({
      where: { studentId: access.student.id },
      select: {
        problemId: true,
        status: true,
        attempts: true,
        acceptedCount: true,
        firstSolvedAt: true,
        lastAttemptedAt: true,
      },
    }),
  ]);
  const progressByProblem = new Map(
    progressRows.map((row) => [row.problemId, row]),
  );
  return problems.map((problem) => {
    const progress = progressByProblem.get(problem.id) ?? null;
    const assignments = assignmentByProblem.get(problem.id) ?? [];
    return {
      id: problem.id,
      slug: problem.slug,
      title: problem.title,
      description: problem.description,
      difficulty: problem.difficulty,
      visibility: problem.visibility,
      timeLimitMs: problem.timeLimitMs,
      memoryLimitKb: problem.memoryLimitKb,
      hiddenTestCount: problem._count.testCases,
      progress: progress
        ? {
            status: progress.status as "ATTEMPTED" | "SOLVED",
            attempts: progress.attempts,
            acceptedCount: progress.acceptedCount,
            firstSolvedAt: progress.firstSolvedAt,
            lastAttemptedAt: progress.lastAttemptedAt,
          }
        : null,
      assignment: assignments[0] ?? null,
      assignments,
    } satisfies StudentProblemSummary;
  });
}

function timezoneDateKey(date: Date, timeZone = COLLEGE_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value ?? "";
  const month = parts.find((part) => part.type === "month")?.value ?? "";
  const day = parts.find((part) => part.type === "day")?.value ?? "";
  return `${year}-${month}-${day}`;
}

/**
 * Calculates the current consecutive-day accepted streak using calendar dates
 * in the configured college timezone. A streak ending yesterday still counts
 * until the end of today so students are not penalized early in the day.
 */
export function calculateCurrentStreak(
  acceptedDates: Date[],
  now: Date = new Date(),
  timeZone = COLLEGE_TIMEZONE,
): number {
  if (acceptedDates.length === 0) return 0;
  const days = new Set(acceptedDates.map((date) => timezoneDateKey(date, timeZone)));

  const start = new Date(now.getTime());
  let cursor = new Date(start.getTime());
  const todayKey = timezoneDateKey(cursor, timeZone);
  if (!days.has(todayKey)) {
    cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
    const yesterdayKey = timezoneDateKey(cursor, timeZone);
    if (!days.has(yesterdayKey)) return 0;
  }

  let streak = 0;
  for (let i = 0; i < 3660; i += 1) {
    const key = timezoneDateKey(cursor, timeZone);
    if (!days.has(key)) break;
    streak += 1;
    cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
  }
  return streak;
}

export async function getStudentDashboardOverview(userId: string) {
  const baseProfile = await getStudentDashboardData(userId);
  if (!baseProfile.profile) {
    return {
      profile: null,
      stats: {
        solvedProblems: 0,
        attemptedProblems: 0,
        totalSubmissions: 0,
        acceptedSubmissions: 0,
        acceptanceRate: 0,
        currentStreakDays: 0,
      },
      difficultyProgress: DIFFICULTIES.map((difficulty) => ({
        difficulty,
        solved: 0,
        attempted: 0,
      })),
      upcomingDeadlines: [] as Array<{
        id: string;
        title: string;
        dueAt: Date;
        startAt: Date;
        isOpen: boolean;
        isPastDue: boolean;
        questionCount: number;
        solvedCount: number;
        totalPoints: number;
        allowLateSubmission: boolean;
      }>,
      recentActivity: [] as Array<{
        id: string;
        status: SubmissionStatus;
        language: string;
        isRunOnly: boolean;
        problem: { id: string; slug: string; title: string };
        assignmentTitle: string | null;
        submittedAt: Date;
        completedAt: Date | null;
        passedTests: number | null;
        totalTests: number | null;
      }>,
      labs: [] as Array<{
        id: string;
        code: string;
        name: string;
        roomNumber: string;
        description: string | null;
        batch: { id: string; code: string; name: string };
        academicSession: { name: string; isActive: boolean };
      }>,
      dailyActivity: [] as Array<{
        date: string;
        submissions: number;
        accepted: number;
      }>,
      problems: { total: 0, solved: 0, items: [] as StudentProblemSummary[] },
    };
  }

  const access = await resolveStudentAccess(userId);
  const activityStart = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const [
    progressRows,
    submissionCounts,
    acceptedRows,
    recentSubmissions,
    accessibleProblems,
    assignmentRows,
    labs,
    acceptedAssignmentQuestions,
    dailySubmissionRows,
  ] = await Promise.all([
    prisma.studentProgress.findMany({
      where: { studentId: access.student.id },
      select: {
        status: true,
        problemId: true,
        problem: { select: { difficulty: true } },
      },
    }),
    prisma.submission.groupBy({
      by: ["status"],
      where: { studentId: access.student.id, isRunOnly: false },
      _count: { _all: true },
    }),
    prisma.submission.findMany({
      where: {
        studentId: access.student.id,
        isRunOnly: false,
        status: "ACCEPTED",
        completedAt: { not: null },
      },
      orderBy: { completedAt: "desc" },
      take: 1000,
      select: { completedAt: true },
    }),
    prisma.submission.findMany({
      where: { studentId: access.student.id },
      orderBy: { submittedAt: "desc" },
      take: 8,
      select: {
        id: true,
        status: true,
        language: true,
        isRunOnly: true,
        submittedAt: true,
        completedAt: true,
        passedTests: true,
        totalTests: true,
        problem: { select: { id: true, slug: true, title: true } },
        assignmentQuestion: {
          select: { assignment: { select: { title: true } } },
        },
      },
    }),
    loadAccessibleProblemRows(access),
    listTargetedPublishedAssignments(access),
    loadStudentLabEnrollments(access),
    prisma.submission.findMany({
      where: {
        studentId: access.student.id,
        isRunOnly: false,
        status: "ACCEPTED",
        assignmentQuestionId: { not: null },
      },
      select: { assignmentQuestionId: true },
    }),
    prisma.submission.findMany({
      where: {
        studentId: access.student.id,
        isRunOnly: false,
        submittedAt: { gte: activityStart },
      },
      select: { submittedAt: true, status: true },
    }),
  ]);

  const difficultyMap = new Map<Difficulty, { solved: number; attempted: number }>();
  for (const difficulty of DIFFICULTIES) {
    difficultyMap.set(difficulty, { solved: 0, attempted: 0 });
  }
  const solvedProblemIds = new Set<string>();
  for (const progress of progressRows) {
    const entry = difficultyMap.get(progress.problem.difficulty);
    if (entry) entry.attempted += 1;
    if (progress.status === "SOLVED") {
      solvedProblemIds.add(progress.problemId);
      if (entry) entry.solved += 1;
    }
  }

  const statusCounts = new Map<SubmissionStatus, number>();
  let totalSubmissions = 0;
  for (const group of submissionCounts) {
    statusCounts.set(group.status, group._count._all);
    totalSubmissions += group._count._all;
  }
  const acceptedSubmissions = statusCounts.get("ACCEPTED") ?? 0;
  const acceptanceRate =
    totalSubmissions > 0
      ? Math.round((acceptedSubmissions / totalSubmissions) * 1000) / 10
      : 0;
  const currentStreakDays = calculateCurrentStreak(
    acceptedRows
      .map((row) => row.completedAt)
      .filter((date): date is Date => date !== null),
  );

  const now = new Date();
  const acceptedQuestionIds = new Set(
    acceptedAssignmentQuestions
      .map((row) => row.assignmentQuestionId)
      .filter((id): id is string => id !== null),
  );
  const upcomingDeadlines = assignmentRows
    .filter((assignment) => assignment.dueAt.getTime() >= now.getTime())
    .slice(0, 5)
    .map((assignment) => ({
      id: assignment.id,
      title: assignment.title,
      dueAt: assignment.dueAt,
      startAt: assignment.startAt,
      isOpen:
        assignment.startAt.getTime() <= now.getTime() &&
        assignment.dueAt.getTime() >= now.getTime(),
      isPastDue: assignment.dueAt.getTime() < now.getTime(),
      questionCount: assignment.questions.length,
      solvedCount: assignment.questions.filter((question) =>
        acceptedQuestionIds.has(question.id),
      ).length,
      totalPoints: assignment.questions.reduce(
        (sum, question) => sum + question.points,
        0,
      ),
      allowLateSubmission: assignment.allowLateSubmission,
    }));
  const activityByDate = new Map<string, { submissions: number; accepted: number }>();
  for (let index = 13; index >= 0; index -= 1) {
    const key = timezoneDateKey(
      new Date(now.getTime() - index * 24 * 60 * 60 * 1000),
    );
    activityByDate.set(key, { submissions: 0, accepted: 0 });
  }
  for (const row of dailySubmissionRows) {
    const key = timezoneDateKey(row.submittedAt);
    const entry = activityByDate.get(key);
    if (!entry) continue;
    entry.submissions += 1;
    if (row.status === "ACCEPTED") entry.accepted += 1;
  }
  const dailyActivity = [...activityByDate.entries()].map(([date, entry]) => ({
    date,
    submissions: entry.submissions,
    accepted: entry.accepted,
  }));

  return {
    profile: baseProfile.profile,
    stats: {
      solvedProblems: solvedProblemIds.size,
      attemptedProblems: progressRows.length,
      totalSubmissions,
      acceptedSubmissions,
      acceptanceRate,
      currentStreakDays,
    },
    difficultyProgress: DIFFICULTIES.map((difficulty) => ({
      difficulty,
      ...difficultyMap.get(difficulty)!,
    })),
    upcomingDeadlines,
    recentActivity: recentSubmissions.map((submission) => ({
      id: submission.id,
      status: submission.status,
      language: submission.language,
      isRunOnly: submission.isRunOnly,
      problem: submission.problem,
      assignmentTitle:
        submission.assignmentQuestion?.assignment.title ?? null,
      submittedAt: submission.submittedAt,
      completedAt: submission.completedAt,
      passedTests: submission.passedTests,
      totalTests: submission.totalTests,
    })),
    labs,
    dailyActivity,
    problems: {
      total: accessibleProblems.length,
      solved: accessibleProblems.filter(
        (problem) => problem.progress?.status === "SOLVED",
      ).length,
      items: accessibleProblems.slice(0, 4),
    },
  };
}

export interface StudentProblemListQuery {
  page: number;
  pageSize: number;
  q?: string;
  difficulty?: Difficulty;
  solved?: "all" | "solved" | "unsolved";
}

export async function listStudentProblems(
  userId: string,
  query: StudentProblemListQuery,
) {
  const access = await resolveStudentAccess(userId);
  const all = await loadAccessibleProblemRows(access);
  const q = query.q?.trim().toLowerCase();
  const filtered = all.filter((problem) => {
    if (query.difficulty && problem.difficulty !== query.difficulty) {
      return false;
    }
    if (
      query.solved === "solved" &&
      problem.progress?.status !== "SOLVED"
    ) {
      return false;
    }
    if (
      query.solved === "unsolved" &&
      problem.progress?.status === "SOLVED"
    ) {
      return false;
    }
    if (
      q &&
      !problem.title.toLowerCase().includes(q) &&
      !problem.slug.toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });
  const total = filtered.length;
  const start = (query.page - 1) * query.pageSize;
  const items = filtered.slice(start, start + query.pageSize);
  return {
    items,
    meta: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    },
  };
}

export async function getStudentProblemWorkspace(
  userId: string,
  slug: string,
  options: { assignmentId?: string | null; now?: Date } = {},
) {
  const access = await resolveStudentAccess(userId);
  const now = options.now ?? new Date();
  const problem = await prisma.problem.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      title: true,
      description: true,
      inputFormat: true,
      outputFormat: true,
      constraints: true,
      difficulty: true,
      visibility: true,
      status: true,
      timeLimitMs: true,
      memoryLimitKb: true,
      templates: {
        orderBy: { language: "asc" },
        select: { language: true, starterCode: true },
      },
      // Hidden test cases are filtered at the query level.
      testCases: {
        where: { isHidden: false },
        orderBy: { order: "asc" },
        select: {
          id: true,
          order: true,
          input: true,
          expectedOutput: true,
          explanation: true,
        },
      },
      _count: {
        select: {
          testCases: { where: { isHidden: true } },
        },
      },
    },
  });
  if (!problem || problem.status !== "PUBLISHED") {
    throw new NotFoundError("Problem not found.");
  }

  let context = await resolveTargetedAssignmentForProblem(
    access,
    problem.id,
    options.assignmentId,
    now,
  );
  if (
    !options.assignmentId &&
    problem.visibility === "PUBLIC" &&
    context &&
    !isWithinSubmissionWindow(context, now)
  ) {
    // A public problem remains available for practice even when a closed
    // assignment also references it. Explicit assignment workspaces keep the
    // assignment context so their deadline remains enforced.
    context = null;
  }
  if (!context && problem.visibility !== "PUBLIC") {
    throw new NotFoundError("Problem not found.");
  }

  const assignmentOptions = (await listTargetedPublishedAssignments(access))
    .filter((assignment) =>
      assignment.questions.some((question) => question.problemId === problem.id),
    )
    .map((assignment) => ({
      id: assignment.id,
      title: assignment.title,
      startAt: assignment.startAt,
      dueAt: assignment.dueAt,
      allowLateSubmission: assignment.allowLateSubmission,
      isOpen:
        assignment.startAt.getTime() <= now.getTime() &&
        assignment.dueAt.getTime() >= now.getTime(),
      isPastDue: assignment.dueAt.getTime() < now.getTime(),
    }));

  const progress = await prisma.studentProgress.findUnique({
    where: {
      studentId_problemId: {
        studentId: access.student.id,
        problemId: problem.id,
      },
    },
    select: {
      status: true,
      attempts: true,
      acceptedCount: true,
      firstSolvedAt: true,
      lastAttemptedAt: true,
    },
  });

  const assignmentView = context
    ? {
        id: context.assignment.id,
        title: context.assignment.title,
        description: context.assignment.description,
        instructions: context.assignment.instructions,
        startAt: context.assignment.startAt,
        dueAt: context.assignment.dueAt,
        allowLateSubmission: context.assignment.allowLateSubmission,
        latePenaltyPercent: context.assignment.latePenaltyPercent,
        lab: context.assignment.lab,
        course: context.assignment.course,
        question: context.question,
      }
    : null;

  const permission = evaluateSubmissionPermission(context, now);

  return {
    problem: {
      id: problem.id,
      slug: problem.slug,
      title: problem.title,
      description: problem.description,
      inputFormat: problem.inputFormat,
      outputFormat: problem.outputFormat,
      constraints: problem.constraints,
      difficulty: problem.difficulty,
      visibility: problem.visibility,
      timeLimitMs: problem.timeLimitMs,
      memoryLimitKb: problem.memoryLimitKb,
      templates: problem.templates,
      testCases: problem.testCases,
      hiddenTestCount: problem._count.testCases,
    },
    assignment: assignmentView,
    assignmentOptions,
    progress: progress
      ? {
          status: progress.status as "ATTEMPTED" | "SOLVED",
          attempts: progress.attempts,
          acceptedCount: progress.acceptedCount,
          firstSolvedAt: progress.firstSolvedAt,
          lastAttemptedAt: progress.lastAttemptedAt,
        }
      : null,
    permissions: permission,
    supportedLanguages: [...SUPPORTED_LANGUAGES],
  };
}

function isWithinSubmissionWindow(
  context: ResolvedAssignmentContext,
  now: Date,
): boolean {
  if (now.getTime() < context.assignment.startAt.getTime()) return false;
  if (
    now.getTime() > context.assignment.dueAt.getTime() &&
    !context.assignment.allowLateSubmission
  ) {
    return false;
  }
  return true;
}

export function evaluateSubmissionPermission(
  context: ResolvedAssignmentContext | null,
  now: Date = new Date(),
): { canRun: boolean; canSubmit: boolean; reason: string | null; code: string | null } {
  if (!context) {
    return { canRun: true, canSubmit: true, reason: null, code: null };
  }
  if (now.getTime() < context.assignment.startAt.getTime()) {
    return {
      canRun: false,
      canSubmit: false,
      reason: "This assignment has not started yet.",
      code: "ASSIGNMENT_NOT_OPEN",
    };
  }
  if (
    now.getTime() > context.assignment.dueAt.getTime() &&
    !context.assignment.allowLateSubmission
  ) {
    return {
      canRun: false,
      canSubmit: false,
      reason: "The deadline for this assignment has passed.",
      code: "ASSIGNMENT_CLOSED",
    };
  }
  return { canRun: true, canSubmit: true, reason: null, code: null };
}

export interface ProblemSubmissionTarget {
  studentId: string;
  problem: {
    id: string;
    slug: string;
    title: string;
    visibility: "PUBLIC" | "LAB" | "ASSIGNMENT";
    timeLimitMs: number;
    memoryLimitKb: number;
  };
  context: ResolvedAssignmentContext | null;
}

/**
 * Resolves a problem for a student-initiated run or submission, enforcing that
 * the problem is published and either public or attached to one of the
 * student's published, targeted assignments.
 */
export async function resolveProblemForSubmission(
  userId: string,
  problemId: string,
  assignmentId: string | null | undefined,
  now: Date = new Date(),
): Promise<ProblemSubmissionTarget> {
  if (assignmentId) {
    const target = await resolveProblemByProblemAndAssignment(
      userId,
      problemId,
      assignmentId,
      now,
    );
    return target;
  }
  return resolveProblemByProblemAndAssignment(userId, problemId, null, now);
}

async function resolveProblemByProblemAndAssignment(
  userId: string,
  problemId: string,
  assignmentId: string | null,
  now: Date,
): Promise<ProblemSubmissionTarget> {
  const access = await resolveStudentAccess(userId);
  const problem = await prisma.problem.findUnique({
    where: { id: problemId },
    select: {
      id: true,
      slug: true,
      title: true,
      visibility: true,
      status: true,
      timeLimitMs: true,
      memoryLimitKb: true,
    },
  });
  if (!problem || problem.status !== "PUBLISHED") {
    throw new NotFoundError("Problem not found.");
  }
  let context = await resolveTargetedAssignmentForProblem(
    access,
    problem.id,
    assignmentId,
    now,
  );
  if (
    !assignmentId &&
    problem.visibility === "PUBLIC" &&
    context &&
    !isWithinSubmissionWindow(context, now)
  ) {
    context = null;
  }
  if (!context && problem.visibility !== "PUBLIC") {
    throw new NotFoundError("Problem not found.");
  }
  return {
    studentId: access.student.id,
    problem: {
      id: problem.id,
      slug: problem.slug,
      title: problem.title,
      visibility: problem.visibility,
      timeLimitMs: problem.timeLimitMs,
      memoryLimitKb: problem.memoryLimitKb,
    },
    context,
  };
}

async function loadStudentLabEnrollments(access: StudentAccessContext) {
  const labIds = [...new Set(access.enrollments.map((entry) => entry.labId))];
  if (labIds.length === 0) return [];
  const [labs, batches] = await Promise.all([
    prisma.lab.findMany({
      where: { id: { in: labIds } },
      orderBy: { name: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        roomNumber: true,
        description: true,
      },
    }),
    prisma.batch.findMany({
      where: {
        id: {
          in: [...new Set(access.enrollments.map((entry) => entry.batchId))],
        },
      },
      select: { id: true, code: true, name: true },
    }),
  ]);
  const labById = new Map(labs.map((lab) => [lab.id, lab]));
  const batchById = new Map(batches.map((batch) => [batch.id, batch]));
  return access.enrollments.flatMap((enrollment) => {
    const lab = labById.get(enrollment.labId);
    const batch = batchById.get(enrollment.batchId);
    if (!lab || !batch) return [];
    return [
      {
        id: lab.id,
        code: lab.code,
        name: lab.name,
        roomNumber: lab.roomNumber,
        description: lab.description,
        batch,
        academicSession: enrollment.academicSession,
      },
    ];
  });
}

export async function getStudentLabs(userId: string) {
  const access = await resolveStudentAccess(userId);
  const enrollments = await loadStudentLabEnrollments(access);
  const labIds = [...new Set(enrollments.map((entry) => entry.id))];
  if (labIds.length === 0) {
    return { student: access.student, labs: [] };
  }
  const [schedules, teacherAssignments] = await Promise.all([
    prisma.labSchedule.findMany({
      where: { labId: { in: labIds }, isActive: true },
      orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }],
      select: {
        id: true,
        labId: true,
        batchId: true,
        dayOfWeek: true,
        startTime: true,
        endTime: true,
        room: true,
        course: { select: { code: true, name: true } },
        batch: { select: { code: true, name: true } },
      },
    }),
    prisma.teacherLabAssignment.findMany({
      where: { labId: { in: labIds }, unassignedAt: null },
      select: {
        labId: true,
        teacher: { select: { user: { select: { name: true } } } },
      },
    }),
  ]);
  const scheduleByLab = new Map<
    string,
    Array<{
      id: string;
      labId: string;
      batchId: string | null;
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      room: string | null;
      course: { code: string; name: string } | null;
      batch: { code: string; name: string } | null;
    }>
  >();
  for (const schedule of schedules) {
    const list = scheduleByLab.get(schedule.labId) ?? [];
    list.push(schedule);
    scheduleByLab.set(schedule.labId, list);
  }
  const teacherByLab = new Map(
    teacherAssignments.map((entry) => [entry.labId, entry.teacher.user.name]),
  );
  return {
    student: access.student,
    labs: enrollments.map((enrollment) => ({
      ...enrollment,
      teacherName: teacherByLab.get(enrollment.id) ?? null,
      schedules: (scheduleByLab.get(enrollment.id) ?? [])
        .filter(
          (schedule) =>
            schedule.batchId === null || schedule.batchId === enrollment.batch.id,
        )
        .map(({ batchId: _batchId, ...schedule }) => {
          void _batchId;
          return schedule;
        }),
    })),
  };
}

export async function validateSourceCodeForStudent(
  sourceCode: string,
  limits: { maxSourceChars: number },
): Promise<void> {
  if (sourceCode.trim().length === 0) {
    throw new ValidationError("Source code cannot be empty.", [
      { path: "sourceCode", message: "Source code cannot be empty" },
    ]);
  }
  if (sourceCode.length > limits.maxSourceChars) {
    throw new ValidationError(
      `Source code must be ${limits.maxSourceChars} characters or fewer.`,
      [
        {
          path: "sourceCode",
          message: `Source code must be ${limits.maxSourceChars} characters or fewer`,
        },
      ],
    );
  }
}
