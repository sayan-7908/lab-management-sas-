import type {
  LeaderboardPeriod,
  LeaderboardScope,
  Prisma,
} from "@prisma/client";
import {
  COLLEGE_TIMEZONE_SETTING_KEY,
  DEFAULT_LEADERBOARD_WEIGHTS,
  LEADERBOARD_CACHE_PREFIX,
  LEADERBOARD_WEIGHTS_SETTING_KEY,
  calculateLeaderboardScore,
  isWithinPeriod,
  leaderboardCacheKey,
  normalizeLeaderboardWeights,
  normalizeTimeZone,
  rankLeaderboardEntries,
  resolvePeriodWindow,
  type LeaderboardScoreBreakdown,
  type LeaderboardWeights,
} from "@/lib/leaderboard";
import type {
  AdminLeaderboardQuery,
  LeaderboardRebuildInput,
  LeaderboardWeightsUpdateInput,
  StudentLeaderboardQuery,
  TeacherLeaderboardQuery,
} from "@/lib/validations/engagement";
import { NotFoundError } from "@/server/api/errors";
import { getRedis } from "@/server/cache/redis";
import { prisma } from "@/server/db/prisma";
import { logger } from "@/server/observability/logger";
import {
  auditAdminAction,
  jsonSafe,
  type AdminServiceContext,
} from "@/server/services/admin/shared";
import { resolveStudentAccess } from "@/server/services/student/access";
import { requireTeacherLabScope } from "@/server/services/teaching/shared";

const DIRTY_KEY = "leaderboard:dirty:v1";
const CACHE_TTL_SECONDS = 30;
const DEFAULT_MAX_SNAPSHOT_AGE_MS = 30_000;

// Coalesces concurrent stale-snapshot rebuilds for the same scope so parallel
// dashboard requests do not each load every submission and grade row.
const inFlightScopeRebuilds = new Map<string, Promise<void>>();

async function rebuildScopeSnapshots(options: {
  now: Date;
  scope: LeaderboardScope;
  scopeId: string;
}): Promise<void> {
  const key = `${options.scope}:${options.scopeId}`;
  const existing = inFlightScopeRebuilds.get(key);
  if (existing) {
    await existing;
    return;
  }
  const promise = rebuildLeaderboardSnapshots({
    now: options.now,
    scope: options.scope,
    scopeId: options.scopeId,
  })
    .then(() => undefined)
    .finally(() => {
      if (inFlightScopeRebuilds.get(key) === promise) {
        inFlightScopeRebuilds.delete(key);
      }
    });
  inFlightScopeRebuilds.set(key, promise);
  await promise;
}
const LEADERBOARD_ENTRY_LIMIT = 100;

export interface LeaderboardConfiguration {
  timeZone: string;
  weights: LeaderboardWeights;
  weightsUpdatedAt: Date | null;
}

export async function getLeaderboardConfiguration(): Promise<LeaderboardConfiguration> {
  const settings = await prisma.systemSetting.findMany({
    where: {
      key: {
        in: [COLLEGE_TIMEZONE_SETTING_KEY, LEADERBOARD_WEIGHTS_SETTING_KEY],
      },
    },
    select: { key: true, value: true, updatedAt: true },
  });
  const byKey = new Map(settings.map((setting) => [setting.key, setting]));
  const zoneSetting = byKey.get(COLLEGE_TIMEZONE_SETTING_KEY);
  const weightsSetting = byKey.get(LEADERBOARD_WEIGHTS_SETTING_KEY);
  return {
    timeZone: normalizeTimeZone(
      typeof zoneSetting?.value === "string" ? zoneSetting.value : null,
    ),
    weights: normalizeLeaderboardWeights(weightsSetting?.value),
    weightsUpdatedAt: weightsSetting?.updatedAt ?? null,
  };
}

export async function getLeaderboardWeights(): Promise<LeaderboardWeights> {
  return (await getLeaderboardConfiguration()).weights;
}

export async function markLeaderboardDirty(): Promise<void> {
  try {
    await getRedis().set(DIRTY_KEY, String(Date.now()), "EX", 3_600);
  } catch (error) {
    logger.warn("leaderboard.mark_dirty_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }
  await invalidateLeaderboardCache();
}

async function isLeaderboardDirty(computedAt: Date | null): Promise<boolean> {
  try {
    const value = await getRedis().get(DIRTY_KEY);
    if (!value) return false;
    const dirtyAt = Number(value);
    if (!Number.isFinite(dirtyAt)) return true;
    return !computedAt || dirtyAt >= computedAt.getTime();
  } catch {
    return false;
  }
}

async function clearLeaderboardDirty(): Promise<void> {
  try {
    await getRedis().del(DIRTY_KEY);
  } catch {
    // Cache invalidation is best effort; PostgreSQL remains the source of truth.
  }
}

export async function invalidateLeaderboardCache(): Promise<void> {
  try {
    const redis = getRedis();
    let cursor = "0";
    do {
      const [nextCursor, keys] = await redis.scan(
        cursor,
        "MATCH",
        `${LEADERBOARD_CACHE_PREFIX}*`,
        "COUNT",
        200,
      );
      cursor = nextCursor;
      if (keys.length > 0) await redis.del(...keys);
    } while (cursor !== "0");
  } catch (error) {
    logger.warn("leaderboard.cache_invalidation_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
  }
}

async function cacheGetJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await getRedis().get(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function cacheSetJson(key: string, value: unknown): Promise<void> {
  try {
    await getRedis().set(key, JSON.stringify(value), "EX", CACHE_TTL_SECONDS);
  } catch {
    // Fall back to PostgreSQL reads when Redis is unavailable.
  }
}

interface ScopeTarget {
  scope: LeaderboardScope;
  scopeId: string;
  scopeName: string;
  scopeCode: string | null;
  studentIds: Set<string>;
}

interface LoadedStudent {
  id: string;
  studentId: string;
  rollNumber: string | null;
  departmentId: string;
  name: string;
  department: { id: string; code: string; name: string };
}

interface LoadedSubmission {
  studentId: string;
  problemId: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  status: string;
  submittedAt: Date;
  completedAt: Date | null;
}

interface LoadedGrade {
  studentId: string;
  finalScore: number;
  status: "PENDING" | "AUTO_GRADED" | "NEEDS_REVIEW" | "REVIEWED";
  dueAt: Date;
  totalMarks: number;
}

interface RebuildSummary {
  scopes: number;
  periods: LeaderboardPeriod[];
  snapshots: number;
  computedAt: string;
  periodKeys: Partial<Record<LeaderboardPeriod, string>>;
}

interface RawLeaderboardEntry {
  rank: number;
  points: number;
  codingPoints: number;
  assignmentPoints: number;
  consistencyPoints: number;
  easySolved: number;
  mediumSolved: number;
  hardSolved: number;
  acceptanceRate: number;
  student: {
    id: string;
    studentId: string;
    rollNumber: string | null;
    name: string;
    department: { id: string; code: string; name: string };
  };
}

export interface LeaderboardEntry extends RawLeaderboardEntry {
  isCurrentStudent: boolean;
}

export interface CachedLeaderboardSnapshot {
  scope: LeaderboardScope;
  scopeId: string;
  scopeName: string;
  scopeCode: string | null;
  period: LeaderboardPeriod;
  periodKey: string;
  timeZone: string;
  computedAt: string;
  weights: LeaderboardWeights;
  totalStudents: number;
  rows: RawLeaderboardEntry[];
}

export interface LeaderboardView extends Omit<CachedLeaderboardSnapshot, "rows"> {
  limit: number;
  entries: LeaderboardEntry[];
}

interface LeaderboardData {
  students: LoadedStudent[];
  departments: Array<{ id: string; code: string; name: string }>;
  labs: Array<{ id: string; code: string; name: string }>;
  labMemberships: Map<string, Set<string>>;
  submissionsByStudent: Map<string, LoadedSubmission[]>;
  acceptedByStudent: Map<string, Date[]>;
  gradesByStudent: Map<string, LoadedGrade[]>;
}

async function loadLeaderboardData(): Promise<LeaderboardData> {
  // Large tables are fetched flat and joined to the small lookup tables in
  // memory. Prisma's nested relation loader adds a second query with a huge
  // `IN` list for to-many relations, which is seconds slower at 100k+ rows.
  const [
    students,
    departments,
    labs,
    enrollments,
    submissions,
    problems,
    grades,
    assignments,
  ] = await Promise.all([
    prisma.student.findMany({
      where: { user: { deletedAt: null } },
      orderBy: { studentId: "asc" },
      select: {
        id: true,
        studentId: true,
        rollNumber: true,
        departmentId: true,
        user: { select: { name: true } },
        department: { select: { id: true, code: true, name: true } },
      },
    }),
    prisma.department.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.lab.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.labEnrollment.findMany({
      where: { status: "ACTIVE" },
      select: { labId: true, studentId: true },
    }),
    prisma.$queryRaw<
      Array<{
        studentId: string;
        problemId: string;
        status: string;
        submittedAt: Date;
        completedAt: Date | null;
      }>
    >`
      SELECT "studentId", "problemId", status, "submittedAt", "completedAt"
      FROM "Submission"
      WHERE "isRunOnly" = false
    `,
    prisma.problem.findMany({
      select: { id: true, difficulty: true },
    }),
    prisma.$queryRaw<
      Array<{
        assignmentId: string;
        studentId: string;
        finalScore: number;
        status: LoadedGrade["status"];
      }>
    >`
      SELECT g."assignmentId", g."studentId", g."finalScore", g.status
      FROM "AssignmentGrade" g
      JOIN "Assignment" a ON a.id = g."assignmentId"
      WHERE a.status IN ('PUBLISHED', 'ARCHIVED')
    `,
    prisma.assignment.findMany({
      where: { status: { in: ["PUBLISHED", "ARCHIVED"] } },
      select: {
        id: true,
        dueAt: true,
        questions: { select: { points: true } },
      },
    }),
  ]);

  const difficultyByProblemId = new Map(
    problems.map((problem) => [problem.id, problem.difficulty]),
  );
  const assignmentById = new Map(
    assignments.map((assignment) => [
      assignment.id,
      {
        dueAt: assignment.dueAt,
        totalMarks: assignment.questions.reduce(
          (sum, question) => sum + question.points,
          0,
        ),
      },
    ]),
  );

  const studentIds = new Set(students.map((student) => student.id));
  const labMemberships = new Map<string, Set<string>>();
  for (const enrollment of enrollments) {
    if (!studentIds.has(enrollment.studentId)) continue;
    const set = labMemberships.get(enrollment.labId) ?? new Set<string>();
    set.add(enrollment.studentId);
    labMemberships.set(enrollment.labId, set);
  }

  const submissionsByStudent = new Map<string, LoadedSubmission[]>();
  const acceptedByStudent = new Map<string, Date[]>();
  for (const submission of submissions) {
    if (!studentIds.has(submission.studentId)) continue;
    const difficulty = difficultyByProblemId.get(submission.problemId);
    if (!difficulty) continue;
    const entry: LoadedSubmission = {
      studentId: submission.studentId,
      problemId: submission.problemId,
      difficulty,
      status: submission.status,
      submittedAt: submission.submittedAt,
      completedAt: submission.completedAt,
    };
    const list = submissionsByStudent.get(submission.studentId) ?? [];
    list.push(entry);
    submissionsByStudent.set(submission.studentId, list);
    if (submission.status === "ACCEPTED") {
      const accepted = acceptedByStudent.get(submission.studentId) ?? [];
      accepted.push(submission.completedAt ?? submission.submittedAt);
      acceptedByStudent.set(submission.studentId, accepted);
    }
  }

  const gradesByStudent = new Map<string, LoadedGrade[]>();
  for (const grade of grades) {
    if (!studentIds.has(grade.studentId)) continue;
    const assignment = assignmentById.get(grade.assignmentId);
    if (!assignment) continue;
    const entry: LoadedGrade = {
      studentId: grade.studentId,
      finalScore: grade.finalScore,
      status: grade.status,
      dueAt: assignment.dueAt,
      totalMarks: assignment.totalMarks,
    };
    const list = gradesByStudent.get(grade.studentId) ?? [];
    list.push(entry);
    gradesByStudent.set(grade.studentId, list);
  }

  return {
    students: students.map((student) => ({
      id: student.id,
      studentId: student.studentId,
      rollNumber: student.rollNumber,
      departmentId: student.departmentId,
      name: student.user.name,
      department: student.department,
    })),
    departments,
    labs,
    labMemberships,
    submissionsByStudent,
    acceptedByStudent,
    gradesByStudent,
  };
}

function buildScopeTargets(
  data: LeaderboardData,
  filter?: { scope?: LeaderboardScope; scopeId?: string },
): ScopeTarget[] {
  const allStudents = new Set(data.students.map((student) => student.id));
  const college: ScopeTarget = {
    scope: "COLLEGE",
    scopeId: "COLLEGE",
    scopeName: "College-wide",
    scopeCode: null,
    studentIds: allStudents,
  };
  if (filter?.scope === "COLLEGE") return [college];

  if (filter?.scope === "DEPARTMENT") {
    const department = data.departments.find(
      (entry) => entry.id === filter.scopeId,
    );
    if (!department) throw new NotFoundError("Department not found.");
    return [
      {
        scope: "DEPARTMENT",
        scopeId: department.id,
        scopeName: department.name,
        scopeCode: department.code,
        studentIds: new Set(
          data.students
            .filter((student) => student.departmentId === department.id)
            .map((student) => student.id),
        ),
      },
    ];
  }

  if (filter?.scope === "LAB") {
    const lab = data.labs.find((entry) => entry.id === filter.scopeId);
    if (!lab) throw new NotFoundError("Lab not found.");
    return [
      {
        scope: "LAB",
        scopeId: lab.id,
        scopeName: lab.name,
        scopeCode: lab.code,
        studentIds: new Set(data.labMemberships.get(lab.id) ?? []),
      },
    ];
  }

  const targets: ScopeTarget[] = [college];
  for (const department of data.departments) {
    targets.push({
      scope: "DEPARTMENT",
      scopeId: department.id,
      scopeName: department.name,
      scopeCode: department.code,
      studentIds: new Set(
        data.students
          .filter((student) => student.departmentId === department.id)
          .map((student) => student.id),
      ),
    });
  }
  for (const lab of data.labs) {
    targets.push({
      scope: "LAB",
      scopeId: lab.id,
      scopeName: lab.name,
      scopeCode: lab.code,
      studentIds: new Set(data.labMemberships.get(lab.id) ?? []),
    });
  }
  return targets;
}

function computeMetrics(
  data: LeaderboardData,
  period: LeaderboardPeriod,
  now: Date,
  timeZone: string,
  weights: LeaderboardWeights,
): {
  periodKey: string;
  byStudent: Map<string, LeaderboardScoreBreakdown>;
} {
  const window = resolvePeriodWindow(period, now, timeZone);
  const byStudent = new Map<string, LeaderboardScoreBreakdown>();
  for (const student of data.students) {
    const submissions = data.submissionsByStudent.get(student.id) ?? [];
    const grades = data.gradesByStudent.get(student.id) ?? [];
    const periodSubmissions = submissions
      .filter((submission) => isWithinPeriod(submission.submittedAt, window))
      .map((submission) => ({
        problemId: submission.problemId,
        difficulty: submission.difficulty,
        status: submission.status as
          | "PENDING"
          | "RUNNING"
          | "ACCEPTED"
          | "WRONG_ANSWER"
          | "TIME_LIMIT_EXCEEDED"
          | "MEMORY_LIMIT_EXCEEDED"
          | "COMPILATION_ERROR"
          | "RUNTIME_ERROR"
          | "SYSTEM_ERROR",
        submittedAt: submission.submittedAt,
        completedAt: submission.completedAt,
      }));
    const periodGrades = grades
      .filter((grade) => isWithinPeriod(grade.dueAt, window))
      .map((grade) => ({
        finalScore: grade.finalScore,
        totalMarks: grade.totalMarks,
        status: grade.status,
        dueAt: grade.dueAt,
      }));
    byStudent.set(
      student.id,
      calculateLeaderboardScore({
        acceptedTimestamps: data.acceptedByStudent.get(student.id) ?? [],
        periodSubmissions,
        periodAssignmentGrades: periodGrades,
        now,
        timeZone,
        weights,
      }),
    );
  }
  return { periodKey: window.periodKey, byStudent };
}

export async function rebuildLeaderboardSnapshots(
  options: {
    now?: Date;
    scope?: LeaderboardScope;
    scopeId?: string;
    period?: LeaderboardPeriod;
  } = {},
): Promise<RebuildSummary> {
  const now = options.now ?? new Date();
  const config = await getLeaderboardConfiguration();
  const data = await loadLeaderboardData();
  const targets = buildScopeTargets(
    data,
    options.scope
      ? { scope: options.scope, scopeId: options.scopeId }
      : undefined,
  );
  const periods: LeaderboardPeriod[] = options.period
    ? [options.period]
    : ["ALL_TIME", "WEEKLY", "MONTHLY"];
  const metrics = new Map<
    LeaderboardPeriod,
    { periodKey: string; byStudent: Map<string, LeaderboardScoreBreakdown> }
  >();
  for (const period of periods) {
    metrics.set(
      period,
      computeMetrics(data, period, now, config.timeZone, config.weights),
    );
  }

  const studentById = new Map(data.students.map((student) => [student.id, student]));
  let snapshotCount = 0;

  await prisma.$transaction(
    async (tx) => {
      for (const target of targets) {
        for (const period of periods) {
          const periodMetrics = metrics.get(period)!;
          const entries = [...target.studentIds]
            .map((studentId) => {
              const breakdown = periodMetrics.byStudent.get(studentId)!;
              return {
                studentId,
                points: breakdown.points,
                codingPoints: breakdown.codingPoints,
                assignmentPoints: breakdown.assignmentPoints,
                consistencyPoints: breakdown.consistencyPoints,
                easySolved: breakdown.easySolved,
                mediumSolved: breakdown.mediumSolved,
                hardSolved: breakdown.hardSolved,
                acceptanceRate: breakdown.acceptanceRate,
                lastAcceptedAt: breakdown.lastAcceptedAt,
              };
            })
            .filter((entry) => studentById.has(entry.studentId));
          const ranked = rankLeaderboardEntries(entries);
          await tx.leaderboard.deleteMany({
            where: {
              scope: target.scope,
              scopeId: target.scopeId,
              period,
            },
          });
          if (ranked.length > 0) {
            await tx.leaderboard.createMany({
              data: ranked.map((entry) => ({
                scope: target.scope,
                scopeId: target.scopeId,
                period,
                periodKey: periodMetrics.periodKey,
                studentId: entry.studentId,
                rank: entry.rank,
                points: entry.points,
                codingPoints: entry.codingPoints,
                assignmentPoints: entry.assignmentPoints,
                consistencyPoints: entry.consistencyPoints,
                easySolved: entry.easySolved,
                mediumSolved: entry.mediumSolved,
                hardSolved: entry.hardSolved,
                acceptanceRate: entry.acceptanceRate,
                computedAt: now,
              })),
            });
            snapshotCount += ranked.length;
          }
        }
      }
    },
    { timeout: 60_000 },
  );

  await invalidateLeaderboardCache();
  if (!options.scope && !options.period) {
    await clearLeaderboardDirty();
  }
  return {
    scopes: targets.length,
    periods,
    snapshots: snapshotCount,
    computedAt: now.toISOString(),
    periodKeys: Object.fromEntries(
      [...metrics.entries()].map(([period, entry]) => [period, entry.periodKey]),
    ),
  };
}

function mapSnapshotRows(
  rows: Array<{
    rank: number;
    points: number;
    codingPoints: number;
    assignmentPoints: number;
    consistencyPoints: number;
    easySolved: number;
    mediumSolved: number;
    hardSolved: number;
    acceptanceRate: number;
    student: {
      id: string;
      studentId: string;
      rollNumber: string | null;
      user: { name: string };
      department: { id: string; code: string; name: string };
    };
  }>,
): RawLeaderboardEntry[] {
  return rows.map((row) => ({
    rank: row.rank,
    points: row.points,
    codingPoints: row.codingPoints,
    assignmentPoints: row.assignmentPoints,
    consistencyPoints: row.consistencyPoints,
    easySolved: row.easySolved,
    mediumSolved: row.mediumSolved,
    hardSolved: row.hardSolved,
    acceptanceRate: row.acceptanceRate,
    student: {
      id: row.student.id,
      studentId: row.student.studentId,
      rollNumber: row.student.rollNumber,
      name: row.student.user.name,
      department: row.student.department,
    },
  }));
}

async function querySnapshotRows(
  scope: LeaderboardScope,
  scopeId: string,
  period: LeaderboardPeriod,
  periodKey: string,
) {
  const [rows, totalStudents] = await Promise.all([
    prisma.leaderboard.findMany({
      where: { scope, scopeId, period, periodKey },
      orderBy: [{ rank: "asc" }, { studentId: "asc" }],
      take: LEADERBOARD_ENTRY_LIMIT,
      select: {
        rank: true,
        points: true,
        codingPoints: true,
        assignmentPoints: true,
        consistencyPoints: true,
        easySolved: true,
        mediumSolved: true,
        hardSolved: true,
        acceptanceRate: true,
        computedAt: true,
        student: {
          select: {
            id: true,
            studentId: true,
            rollNumber: true,
            user: { select: { name: true } },
            department: { select: { id: true, code: true, name: true } },
          },
        },
      },
    }),
    prisma.leaderboard.count({
      where: { scope, scopeId, period, periodKey },
    }),
  ]);
  return { rows, totalStudents };
}

async function getSnapshotInternal(options: {
  scope: LeaderboardScope;
  scopeId: string;
  period: LeaderboardPeriod;
  scopeName: string;
  scopeCode: string | null;
  now?: Date;
  maxAgeMs?: number;
  forceRebuild?: boolean;
}): Promise<CachedLeaderboardSnapshot> {
  const now = options.now ?? new Date();
  const config = await getLeaderboardConfiguration();
  const window = resolvePeriodWindow(options.period, now, config.timeZone);
  const cacheKey = leaderboardCacheKey(
    options.scope,
    options.scopeId,
    options.period,
    window.periodKey,
  );
  if (!options.forceRebuild) {
    const cached = await cacheGetJson<CachedLeaderboardSnapshot>(cacheKey);
    if (cached) return cached;
  }

  const initial = await querySnapshotRows(
    options.scope,
    options.scopeId,
    options.period,
    window.periodKey,
  );
  const latestComputedAt = initial.rows[0]?.computedAt ?? null;
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_SNAPSHOT_AGE_MS;
  const stale =
    options.forceRebuild ||
    initial.rows.length === 0 ||
    !latestComputedAt ||
    now.getTime() - latestComputedAt.getTime() > maxAgeMs ||
    (await isLeaderboardDirty(latestComputedAt));

  let rows = initial.rows;
  let totalStudents = initial.totalStudents;
  let computedAt = latestComputedAt ?? now;
  if (stale) {
    await rebuildScopeSnapshots({
      now,
      scope: options.scope,
      scopeId: options.scopeId,
    });
    const refreshed = await querySnapshotRows(
      options.scope,
      options.scopeId,
      options.period,
      window.periodKey,
    );
    rows = refreshed.rows;
    totalStudents = refreshed.totalStudents;
    computedAt = refreshed.rows[0]?.computedAt ?? now;
  }

  const snapshot: CachedLeaderboardSnapshot = {
    scope: options.scope,
    scopeId: options.scopeId,
    scopeName: options.scopeName,
    scopeCode: options.scopeCode,
    period: options.period,
    periodKey: window.periodKey,
    timeZone: config.timeZone,
    computedAt: computedAt.toISOString(),
    weights: config.weights,
    totalStudents,
    rows: mapSnapshotRows(rows),
  };
  await cacheSetJson(cacheKey, snapshot);
  return snapshot;
}

function toView(
  snapshot: CachedLeaderboardSnapshot,
  limit: number,
  currentStudentId?: string,
): LeaderboardView {
  const { rows, ...metadata } = snapshot;
  return {
    ...metadata,
    limit,
    entries: rows.slice(0, limit).map((entry) => ({
      ...entry,
      isCurrentStudent: entry.student.id === currentStudentId,
    })),
  };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lists department and lab choices for admin leaderboard filters. */
export async function getAdminLeaderboardOptions(): Promise<{
  departments: Array<{ id: string; code: string; name: string }>;
  labs: Array<{ id: string; code: string; name: string; status: string }>;
}> {
  const [departments, labs] = await Promise.all([
    prisma.department.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.lab.findMany({
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, status: true },
    }),
  ]);
  return { departments, labs };
}

async function resolveAdminScope(scope: LeaderboardScope, scopeId?: string) {
  if (scope === "COLLEGE") {
    return {
      scope,
      scopeId: "COLLEGE",
      scopeName: "College-wide",
      scopeCode: null,
    };
  }
  if (scope === "DEPARTMENT") {
    if (!scopeId || !UUID_PATTERN.test(scopeId)) {
      throw new NotFoundError("Department not found.");
    }
    const department = await prisma.department.findUnique({
      where: { id: scopeId },
      select: { id: true, code: true, name: true },
    });
    if (!department) throw new NotFoundError("Department not found.");
    return {
      scope,
      scopeId: department.id,
      scopeName: department.name,
      scopeCode: department.code,
    };
  }
  if (!scopeId || !UUID_PATTERN.test(scopeId)) {
    throw new NotFoundError("Lab not found.");
  }
  const lab = await prisma.lab.findUnique({
    where: { id: scopeId },
    select: { id: true, code: true, name: true },
  });
  if (!lab) throw new NotFoundError("Lab not found.");
  return {
    scope,
    scopeId: lab.id,
    scopeName: lab.name,
    scopeCode: lab.code,
  };
}

export async function getAdminLeaderboard(
  query: AdminLeaderboardQuery,
  options: { now?: Date; maxAgeMs?: number } = {},
): Promise<LeaderboardView> {
  const target = await resolveAdminScope(query.scope, query.scopeId);
  const snapshot = await getSnapshotInternal({
    ...target,
    period: query.period,
    now: options.now,
    maxAgeMs: options.maxAgeMs,
  });
  return toView(snapshot, query.limit);
}

export async function getTeacherLeaderboard(
  userId: string,
  query: TeacherLeaderboardQuery,
  options: { now?: Date; maxAgeMs?: number } = {},
): Promise<
  LeaderboardView & {
    lab: { id: string; code: string; name: string };
  }
> {
  const scope = await requireTeacherLabScope(userId);
  if (query.scope === "COLLEGE") {
    const snapshot = await getSnapshotInternal({
      scope: "COLLEGE",
      scopeId: "COLLEGE",
      scopeName: "College-wide",
      scopeCode: null,
      period: query.period,
      now: options.now,
      maxAgeMs: options.maxAgeMs,
    });
    return {
      ...toView(snapshot, query.limit),
      lab: { id: scope.lab.id, code: scope.lab.code, name: scope.lab.name },
    };
  }
  if (query.scopeId && query.scopeId !== scope.lab.id) {
    throw new NotFoundError("Lab not found.");
  }
  const snapshot = await getSnapshotInternal({
    scope: "LAB",
    scopeId: scope.lab.id,
    scopeName: scope.lab.name,
    scopeCode: scope.lab.code,
    period: query.period,
    now: options.now,
    maxAgeMs: options.maxAgeMs,
  });
  return {
    ...toView(snapshot, query.limit),
    lab: { id: scope.lab.id, code: scope.lab.code, name: scope.lab.name },
  };
}

export interface StudentLeaderboardOptions {
  department: { id: string; code: string; name: string };
  labs: Array<{ id: string; code: string; name: string }>;
}

export async function getStudentLeaderboardOptions(
  userId: string,
): Promise<StudentLeaderboardOptions> {
  const access = await resolveStudentAccess(userId);
  const labs = new Map<string, { id: string; code: string; name: string }>();
  for (const enrollment of access.enrollments) {
    labs.set(enrollment.lab.id, enrollment.lab);
  }
  return {
    department: access.student.department,
    labs: [...labs.values()].sort((left, right) =>
      left.code.localeCompare(right.code),
    ),
  };
}

export async function getStudentLeaderboard(
  userId: string,
  query: StudentLeaderboardQuery,
  options: { now?: Date; maxAgeMs?: number } = {},
): Promise<
  LeaderboardView & {
    ownEntry: LeaderboardEntry | null;
    ownStudentId: string;
  }
> {
  const access = await resolveStudentAccess(userId);
  let target: {
    scope: LeaderboardScope;
    scopeId: string;
    scopeName: string;
    scopeCode: string | null;
  };
  if (query.scope === "COLLEGE") {
    target = {
      scope: "COLLEGE",
      scopeId: "COLLEGE",
      scopeName: "College-wide",
      scopeCode: null,
    };
  } else if (query.scope === "DEPARTMENT") {
    if (
      query.scopeId &&
      query.scopeId !== access.student.department.id
    ) {
      throw new NotFoundError("Department not found.");
    }
    target = {
      scope: "DEPARTMENT",
      scopeId: access.student.department.id,
      scopeName: access.student.department.name,
      scopeCode: access.student.department.code,
    };
  } else {
    const allowedLabIds = new Set(
      access.enrollments.map((enrollment) => enrollment.labId),
    );
    if (!query.scopeId || !allowedLabIds.has(query.scopeId)) {
      throw new NotFoundError("Lab not found.");
    }
    const enrollment = access.enrollments.find(
      (entry) => entry.labId === query.scopeId,
    )!;
    target = {
      scope: "LAB",
      scopeId: enrollment.lab.id,
      scopeName: enrollment.lab.name,
      scopeCode: enrollment.lab.code,
    };
  }
  const snapshot = await getSnapshotInternal({
    ...target,
    period: query.period,
    now: options.now,
    maxAgeMs: options.maxAgeMs,
  });
  const view = toView(snapshot, query.limit, access.student.id);
  const topEntry = view.entries.find(
    (entry) => entry.student.id === access.student.id,
  );
  let ownEntry: LeaderboardEntry | null = topEntry ?? null;
  if (!ownEntry) {
    const row = await prisma.leaderboard.findUnique({
      where: {
        scope_scopeId_period_periodKey_studentId: {
          scope: target.scope,
          scopeId: target.scopeId,
          period: query.period,
          periodKey: snapshot.periodKey,
          studentId: access.student.id,
        },
      },
      select: {
        rank: true,
        points: true,
        codingPoints: true,
        assignmentPoints: true,
        consistencyPoints: true,
        easySolved: true,
        mediumSolved: true,
        hardSolved: true,
        acceptanceRate: true,
        student: {
          select: {
            id: true,
            studentId: true,
            rollNumber: true,
            user: { select: { name: true } },
            department: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });
    if (row) {
      ownEntry = {
        ...mapSnapshotRows([row])[0]!,
        isCurrentStudent: true,
      };
    }
  }
  return {
    ...view,
    ownEntry,
    ownStudentId: access.student.id,
  };
}

export async function rebuildLeaderboardsAsAdmin(
  input: LeaderboardRebuildInput,
  context: AdminServiceContext,
): Promise<RebuildSummary> {
  if (input.scope && input.scope !== "COLLEGE" && !input.scopeId) {
    throw new NotFoundError(
      input.scope === "DEPARTMENT" ? "Department not found." : "Lab not found.",
    );
  }
  const summary = await rebuildLeaderboardSnapshots({
    ...(input.scope ? { scope: input.scope } : {}),
    ...(input.scopeId ? { scopeId: input.scopeId } : {}),
    ...(input.period ? { period: input.period } : {}),
  });
  await auditAdminAction(context, {
    action: "LEADERBOARDS_REBUILT",
    entityType: "Leaderboard",
    metadata: jsonSafe({
      scope: input.scope ?? null,
      scopeId: input.scopeId ?? null,
      period: input.period ?? null,
      summary,
    }),
  });
  return summary;
}

export async function updateLeaderboardWeights(
  input: LeaderboardWeightsUpdateInput,
  context: AdminServiceContext,
): Promise<{
  weights: LeaderboardWeights;
  previous: LeaderboardWeights;
  rebuild: RebuildSummary;
}> {
  const existing = await prisma.systemSetting.findUnique({
    where: { key: LEADERBOARD_WEIGHTS_SETTING_KEY },
  });
  const previous = normalizeLeaderboardWeights(existing?.value);
  const proposed = normalizeLeaderboardWeights({
    ...previous,
    ...Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== undefined),
    ),
  });
  const weights: LeaderboardWeights = {
    ...DEFAULT_LEADERBOARD_WEIGHTS,
    ...proposed,
  };
  await prisma.$transaction(async (tx) => {
    await tx.systemSetting.upsert({
      where: { key: LEADERBOARD_WEIGHTS_SETTING_KEY },
      update: {
        value: jsonSafe(weights) as Prisma.InputJsonValue,
        description:
          "Configurable leaderboard weights for coding, assignment, and consistency points.",
        updatedById: context.actorId,
      },
      create: {
        key: LEADERBOARD_WEIGHTS_SETTING_KEY,
        value: jsonSafe(weights) as Prisma.InputJsonValue,
        description:
          "Configurable leaderboard weights for coding, assignment, and consistency points.",
        updatedById: context.actorId,
      },
    });
    await auditAdminAction(
      context,
      {
        action: "LEADERBOARD_WEIGHTS_UPDATED",
        entityType: "SystemSetting",
        entityId: existing?.id ?? LEADERBOARD_WEIGHTS_SETTING_KEY,
        metadata: jsonSafe({ before: previous, after: weights }),
      },
      tx,
    );
  });
  const rebuild = await rebuildLeaderboardSnapshots();
  return { weights, previous, rebuild };
}
