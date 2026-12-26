/**
 * Reproducible database query-plan review for Phase 7.
 *
 * Seeds a synthetic, realistically sized dataset into an isolated test/perf
 * database (the database name must contain "test" or "perf") and runs
 * EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) against the SQL shapes used by the
 * student dashboard, submission lists, teacher lab-scope queries, leaderboard
 * snapshot reads/rebuilds, notifications, and admin analytics.
 *
 * Usage:
 *   PERF_DATABASE_URL=postgresql://.../college_code_hub_perf?schema=public \
 *     npm run perf:query-plan
 *
 * When PERF_DATABASE_URL is omitted, TEST_DATABASE_URL is used. The target
 * database is truncated before seeding. Never point this at production.
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const STUDENT_COUNT = positiveInt("PERF_STUDENTS", 2500);
const PROBLEM_COUNT = positiveInt("PERF_PROBLEMS", 200);
const SUBMISSION_COUNT = positiveInt("PERF_SUBMISSIONS", 120_000);
const GRADED_SUBMISSION_COUNT = Math.floor(SUBMISSION_COUNT * 0.8334);
const ASSIGNMENT_COUNT = 40;
const QUESTIONS_PER_ASSIGNMENT = 4;
const PROGRESS_PER_STUDENT = 20;
const RESULT_SUBMISSION_COUNT = Math.min(20_000, GRADED_SUBMISSION_COUNT);
const NOTIFICATIONS_PER_STUDENT = 10;
const AUDIT_COUNT = 20_000;
const ANNOUNCEMENT_COUNT = 200;

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return parsed;
}

const rawDatabaseUrl =
  process.env.PERF_DATABASE_URL?.trim() ||
  process.env.TEST_DATABASE_URL?.trim() ||
  "";

if (!rawDatabaseUrl) {
  console.error(
    "Set PERF_DATABASE_URL or TEST_DATABASE_URL to a disposable test/perf database.",
  );
  process.exit(1);
}

const databaseName = decodeURIComponent(new URL(rawDatabaseUrl).pathname.replace(/^\//, ""));
if (!/(test|perf)/i.test(databaseName)) {
  console.error(
    `Refusing to run against database "${databaseName}" because its name does not contain "test" or "perf".`,
  );
  process.exit(1);
}

const prisma = new PrismaClient({
  datasources: { db: { url: rawDatabaseUrl } },
});

/** Deterministic UUID matching the SQL generator below. */
function uuid(prefix: string, index: number): string {
  return `${prefix}-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
}

function sqlUuid(prefix: string, expression: string): string {
  return `('${prefix}-0000-4000-8000-' || lpad(to_hex(${expression}), 12, '0'))::uuid`;
}

function randByte(expression: string): string {
  return `(get_byte(decode(md5(${expression}), 'hex'), 0))`;
}

async function exec(sql: string): Promise<void> {
  await prisma.$executeRawUnsafe(sql);
}

async function truncateApplicationTables(): Promise<void> {
  const tables = await prisma.$queryRawUnsafe<Array<{ tablename: string }>>(
    `SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations' ORDER BY tablename`,
  );
  if (tables.length === 0) {
    throw new Error("No application tables found. Run Prisma migrations first.");
  }
  const quoted = tables
    .map((table) => `"${table.tablename.replace(/"/g, '""')}"`)
    .join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
}

async function seedData(): Promise<void> {
  await exec(`
    INSERT INTO "Department" (id, code, name, "shortName", "isActive", "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000003", "g")},
           'DEPT' || lpad(g::text, 2, '0'),
           'Performance Department ' || g,
           'PD' || g,
           true, now(), now()
    FROM generate_series(1, 20) g
  `);

  await exec(`
    INSERT INTO "AcademicSession" (id, name, "startDate", "endDate", "isActive", "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000005", "g")},
           'Perf Session ' || g, DATE '2025-01-01', DATE '2027-12-31', g = 1, now(), now()
    FROM generate_series(1, 2) g
  `);

  await exec(`
    INSERT INTO "Semester" (id, number, label, "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000004", "g")}, g, 'Semester ' || g, now(), now()
    FROM generate_series(1, 8) g
  `);

  await exec(`
    INSERT INTO "Batch" (id, code, name, "departmentId", "admissionYear", "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000006", "g")},
           'BATCH' || lpad(g::text, 3, '0'),
           'Perf Batch ' || g,
           ${sqlUuid("00000003", "((g - 1) % 20) + 1")},
           2022 + (g % 4), now(), now()
    FROM generate_series(1, 40) g
  `);

  await exec(`
    INSERT INTO "User" (id, name, email, "passwordHash", role, status, "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000010", "g")},
           'Perf Admin ' || g,
           'perf-admin-' || g || '@perf.local',
           'perf-hash-not-a-login', 'SUPER_ADMIN', 'ACTIVE', now(), now()
    FROM generate_series(1, 5) g
  `);
  await exec(`
    INSERT INTO "User" (id, name, email, "passwordHash", role, status, "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000011", "g")},
           'Perf Teacher ' || g,
           'perf-teacher-' || g || '@perf.local',
           'perf-hash-not-a-login', 'TEACHER', 'ACTIVE', now(), now()
    FROM generate_series(1, 20) g
  `);
  await exec(`
    INSERT INTO "User" (id, name, email, "passwordHash", role, status, "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000012", "g")},
           'Perf Student ' || g,
           'perf-student-' || g || '@perf.local',
           'perf-hash-not-a-login', 'STUDENT', 'ACTIVE', now(), now()
    FROM generate_series(1, ${STUDENT_COUNT}) g
  `);

  await exec(`
    INSERT INTO "Teacher" (id, "userId", "teacherId", "departmentId", designation, "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000020", "g")},
           ${sqlUuid("00000011", "g")},
           'T-PERF-' || lpad(g::text, 3, '0'),
           ${sqlUuid("00000003", "((g - 1) % 20) + 1")},
           'Faculty', now(), now()
    FROM generate_series(1, 20) g
  `);

  await exec(`
    INSERT INTO "Student" (id, "userId", "studentId", "departmentId", "currentSemesterId", "batchId", "rollNumber", "admissionYear", "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000021", "g")},
           ${sqlUuid("00000012", "g")},
           'PERF-' || lpad(g::text, 5, '0'),
           ${sqlUuid("00000003", "((g - 1) % 20) + 1")},
           ${sqlUuid("00000004", "((g - 1) % 8) + 1")},
           ${sqlUuid("00000006", "((g - 1) % 40) + 1")},
           'ROLL-' || g,
           2022 + (g % 4), now(), now()
    FROM generate_series(1, ${STUDENT_COUNT}) g
  `);

  await exec(`
    INSERT INTO "Course" (id, code, name, "departmentId", "semesterId", credits, "isActive", "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000007", "g")},
           'COURSE' || lpad(g::text, 3, '0'),
           'Perf Course ' || g,
           ${sqlUuid("00000003", "((g - 1) % 20) + 1")},
           ${sqlUuid("00000004", "((g - 1) % 8) + 1")},
           3, true, now(), now()
    FROM generate_series(1, 50) g
  `);

  await exec(`
    INSERT INTO "Lab" (id, code, name, "roomNumber", capacity, status, "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000030", "g")},
           'LAB' || lpad(g::text, 2, '0'),
           'Perf Lab ' || g,
           'R' || g, 60, 'ACTIVE', now(), now()
    FROM generate_series(1, 10) g
  `);

  await exec(`
    INSERT INTO "TeacherLabAssignment" (id, "labId", "teacherId", "assignedById", "assignedAt", "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000031", "g")},
           ${sqlUuid("00000030", "g")},
           ${sqlUuid("00000020", "g")},
           ${sqlUuid("00000010", "1")},
           now(), now(), now()
    FROM generate_series(1, 10) g
  `);

  await exec(`
    INSERT INTO "LabEnrollment" (id, "labId", "studentId", "batchId", "academicSessionId", status, "source", "enrolledAt", "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000032", "(2 * (s - 1)) + 1")},
           ${sqlUuid("00000030", "((s - 1) % 10) + 1")},
           ${sqlUuid("00000021", "s")},
           ${sqlUuid("00000006", "((s - 1) % 40) + 1")},
           ${sqlUuid("00000005", "1")},
           'ACTIVE'::"EnrollmentStatus", 'MANUAL'::"EnrollmentSource", now(), now(), now()
    FROM generate_series(1, ${STUDENT_COUNT}) s
    UNION ALL
    SELECT ${sqlUuid("00000032", "(2 * (s - 1)) + 2")},
           ${sqlUuid("00000030", "(s % 10) + 1")},
           ${sqlUuid("00000021", "s")},
           ${sqlUuid("00000006", "((s - 1) % 40) + 1")},
           ${sqlUuid("00000005", "1")},
           'ACTIVE'::"EnrollmentStatus", 'MANUAL'::"EnrollmentSource", now(), now(), now()
    FROM generate_series(1, ${STUDENT_COUNT}) s
  `);

  await exec(`
    INSERT INTO "Problem" (id, slug, title, description, difficulty, visibility, status, "labId", "createdById", "timeLimitMs", "memoryLimitKb", "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000040", "p")},
           'perf-problem-' || p,
           'Performance Problem ' || p,
           'Synthetic problem description for query plan review.',
           (CASE p % 3 WHEN 0 THEN 'EASY' WHEN 1 THEN 'MEDIUM' ELSE 'HARD' END)::"Difficulty",
           'LAB', 'PUBLISHED',
           ${sqlUuid("00000030", "((p - 1) % 10) + 1")},
           ${sqlUuid("00000011", "((p - 1) % 10) + 1")},
           2000, 262144, now(), now()
    FROM generate_series(1, ${PROBLEM_COUNT}) p
  `);

  await exec(`
    INSERT INTO "TestCase" (id, "problemId", input, "expectedOutput", explanation, "isHidden", "order")
    SELECT ${sqlUuid("00000041", "((p - 1) * 4) + o")},
           ${sqlUuid("00000040", "p")},
           'input-' || p || '-' || o,
           'output-' || p || '-' || o,
           CASE WHEN o > 2 THEN 'hidden example' ELSE 'visible example' END,
           o > 2,
           o
    FROM generate_series(1, ${PROBLEM_COUNT}) p
    CROSS JOIN generate_series(1, 4) o
  `);

  await exec(`
    INSERT INTO "Assignment" (id, "labId", "createdById", "courseId", title, description, "startAt", "dueAt", status, "allowLateSubmission", "latePenaltyPercent", "publishedAt", "createdAt", "updatedAt")
    SELECT ${sqlUuid("00000050", "a")},
           ${sqlUuid("00000030", "((a - 1) % 10) + 1")},
           ${sqlUuid("00000011", "((a - 1) % 10) + 1")},
           ${sqlUuid("00000007", "((a - 1) % 50) + 1")},
           'Performance Assignment ' || a,
           'Synthetic assignment for query plan review.',
           now() - interval '30 days',
           now() + ((a % 30) || ' days')::interval,
           'PUBLISHED', false, 0, now() - interval '25 days', now(), now()
    FROM generate_series(1, ${ASSIGNMENT_COUNT}) a
  `);

  await exec(`
    INSERT INTO "AssignmentQuestion" (id, "assignmentId", "problemId", "order", points)
    SELECT ${sqlUuid("00000051", "((a - 1) * " + QUESTIONS_PER_ASSIGNMENT + ") + q")},
           ${sqlUuid("00000050", "a")},
           ${sqlUuid("00000040", "((((a - 1) * " + QUESTIONS_PER_ASSIGNMENT + ") + q - 1) % " + PROBLEM_COUNT + ") + 1")},
           q, 10
    FROM generate_series(1, ${ASSIGNMENT_COUNT}) a
    CROSS JOIN generate_series(1, ${QUESTIONS_PER_ASSIGNMENT}) q
  `);

  const assignmentQuestionCount = ASSIGNMENT_COUNT * QUESTIONS_PER_ASSIGNMENT;
  await exec(`
    WITH src AS (
      SELECT g AS n,
             ${randByte("g::text")} AS r1,
             ${randByte("g::text || 'day'")} AS r2,
             ${randByte("g::text || 'sec'")} AS r3,
             ((g - 1) % ${PROBLEM_COUNT}) + 1 AS problem_no
      FROM generate_series(1, ${SUBMISSION_COUNT}) g
    )
    INSERT INTO "Submission" (
      id, "studentId", "problemId", "assignmentQuestionId", "labId",
      language, "sourceCode", "customInput", "isRunOnly", status,
      "passedTests", "totalTests", "submittedAt", "completedAt"
    )
    SELECT ${sqlUuid("00000060", "n")},
           ${sqlUuid("00000021", "((n - 1) % " + STUDENT_COUNT + ") + 1")},
           ${sqlUuid("00000040", "problem_no")},
           CASE
             WHEN n <= ${GRADED_SUBMISSION_COUNT} AND (r1 % 5) < 3
               THEN ${sqlUuid("00000051", "((n - 1) % " + assignmentQuestionCount + ") + 1")}
             ELSE NULL
           END,
           CASE WHEN n % 5 = 0 THEN NULL ELSE ${sqlUuid("00000030", "((problem_no - 1) % 10) + 1")} END,
           (ARRAY['PYTHON','C','CPP','JAVA','JAVASCRIPT'])[(n % 5) + 1]::"Language",
           'print("perf")',
           CASE WHEN n > ${GRADED_SUBMISSION_COUNT} THEN 'perf-custom-input' ELSE NULL END,
           n > ${GRADED_SUBMISSION_COUNT},
           (CASE
              WHEN n > ${GRADED_SUBMISSION_COUNT} THEN
                CASE WHEN n % 2 = 0 THEN 'ACCEPTED' ELSE 'WRONG_ANSWER' END
              WHEN (r1 % 20) BETWEEN 0 AND 6 THEN 'ACCEPTED'
              WHEN (r1 % 20) BETWEEN 7 AND 14 THEN 'WRONG_ANSWER'
              WHEN (r1 % 20) = 15 THEN 'TIME_LIMIT_EXCEEDED'
              WHEN (r1 % 20) = 16 THEN 'RUNTIME_ERROR'
              WHEN (r1 % 20) = 17 THEN 'COMPILATION_ERROR'
              WHEN (r1 % 20) = 18 THEN 'SYSTEM_ERROR'
              ELSE 'PENDING'
            END)::"SubmissionStatus",
           CASE
             WHEN n > ${GRADED_SUBMISSION_COUNT} THEN CASE WHEN n % 2 = 0 THEN 1 ELSE 0 END
             WHEN (r1 % 20) <= 6 THEN 2
             WHEN (r1 % 20) = 19 THEN NULL
             ELSE 0
           END,
           CASE WHEN n > ${GRADED_SUBMISSION_COUNT} THEN 1 ELSE 2 END,
           now() - ((r2 % 120) || ' days')::interval - (((r3 * 53) % 86400) || ' seconds')::interval,
           CASE
             WHEN n > ${GRADED_SUBMISSION_COUNT} THEN now() - ((r2 % 120) || ' days')::interval - (((r3 * 53) % 86400) || ' seconds')::interval + interval '5 seconds'
             WHEN (r1 % 20) = 19 THEN NULL
             ELSE now() - ((r2 % 120) || ' days')::interval - (((r3 * 53) % 86400) || ' seconds')::interval + interval '20 seconds'
           END
    FROM src
  `);

  await exec(`
    WITH src AS (
      SELECT g AS n,
             ((g - 1) % ${STUDENT_COUNT}) + 1 AS student_no,
             (((g - 1) / ${STUDENT_COUNT}) % ${PROBLEM_COUNT}) + 1 AS problem_no
      FROM generate_series(1, ${STUDENT_COUNT * PROGRESS_PER_STUDENT}) g
    )
    INSERT INTO "StudentProgress" (
      id, "studentId", "problemId", status, attempts, "acceptedCount",
      "firstSolvedAt", "lastAttemptedAt", "createdAt", "updatedAt"
    )
    SELECT ${sqlUuid("00000061", "n")},
           ${sqlUuid("00000021", "student_no")},
           ${sqlUuid("00000040", "problem_no")},
           CASE WHEN n % 3 = 0 THEN 'SOLVED' ELSE 'ATTEMPTED' END,
           1 + (n % 5),
           CASE WHEN n % 3 = 0 THEN 1 ELSE 0 END,
           CASE WHEN n % 3 = 0 THEN now() - ((n % 60) || ' days')::interval ELSE NULL END,
           now() - ((n % 30) || ' days')::interval,
           now(), now()
    FROM src
  `);

  await exec(`
    WITH src AS (
      SELECT g AS n,
             ((g - 1) / 2) + 1 AS submission_no,
             ((g - 1) % 2) + 1 AS ord
      FROM generate_series(1, ${RESULT_SUBMISSION_COUNT * 2}) g
    )
    INSERT INTO "SubmissionResult" (
      id, "submissionId", "testCaseId", "order", verdict, "isHiddenSnapshot",
      "executionTimeMs", "memoryKb", stdout, stderr, "createdAt"
    )
    SELECT ${sqlUuid("00000062", "n")},
           ${sqlUuid("00000060", "submission_no")},
           NULL,
           ord,
           (CASE WHEN ord = 1 THEN 'ACCEPTED' ELSE 'WRONG_ANSWER' END)::"SubmissionStatus",
           ord = 2,
           12 + (n % 100),
           1024 + (n % 4096),
           CASE WHEN ord = 1 THEN 'visible stdout' ELSE NULL END,
           CASE WHEN ord = 2 THEN 'hidden stderr' ELSE NULL END,
           now()
    FROM src
  `);

  await exec(`
    WITH src AS (
      SELECT g AS n,
             ((g - 1) / ${STUDENT_COUNT}) + 1 AS assignment_no,
             ((g - 1) % ${STUDENT_COUNT}) + 1 AS student_no,
             ${randByte("g::text")} % 20 AS r
      FROM generate_series(1, ${ASSIGNMENT_COUNT * STUDENT_COUNT}) g
    )
    INSERT INTO "AssignmentGrade" (
      id, "assignmentId", "studentId", "autoScore", "finalScore", status, "isLate",
      "gradedById", "finalizedAt", "createdAt", "updatedAt"
    )
    SELECT ${sqlUuid("00000070", "n")},
           ${sqlUuid("00000050", "assignment_no")},
           ${sqlUuid("00000021", "student_no")},
           (r * 5) % 101,
           (r * 5) % 101,
           (CASE
              WHEN r < 12 THEN 'AUTO_GRADED'
              WHEN r < 18 THEN 'REVIEWED'
              WHEN r < 19 THEN 'NEEDS_REVIEW'
              ELSE 'PENDING'
            END)::"GradeStatus",
           false,
           CASE
             WHEN r >= 12 AND r < 18
               THEN ${sqlUuid("00000011", "((assignment_no - 1) % 10) + 1")}
             ELSE NULL
           END,
           CASE WHEN r >= 12 AND r < 18 THEN now() - interval '1 day' ELSE NULL END,
           now(), now()
    FROM src
  `);

  await exec(`
    INSERT INTO "Leaderboard" (
      id, scope, "scopeId", period, "periodKey", "studentId", rank, points,
      "codingPoints", "assignmentPoints", "consistencyPoints",
      "easySolved", "mediumSolved", "hardSolved", "acceptanceRate", "computedAt"
    )
    SELECT ${sqlUuid("00000080", "s")},
           'COLLEGE', 'college', 'ALL_TIME', 'all-time',
           ${sqlUuid("00000021", "s")},
           s, 3000 - s, 1500 - (s % 100), 300, 100,
           s % 30, s % 20, s % 10, 0.75, now()
    FROM generate_series(1, ${STUDENT_COUNT}) s
  `);
  await exec(`
    INSERT INTO "Leaderboard" (
      id, scope, "scopeId", period, "periodKey", "studentId", rank, points,
      "codingPoints", "assignmentPoints", "consistencyPoints",
      "easySolved", "mediumSolved", "hardSolved", "acceptanceRate", "computedAt"
    )
    SELECT ${sqlUuid("00000080", "(" + STUDENT_COUNT + " + s)")},
           'COLLEGE', 'college', 'WEEKLY', '2026-W52',
           ${sqlUuid("00000021", "s")},
           s, 3000 - s, 1500 - (s % 100), 150, 50,
           s % 30, s % 20, s % 10, 0.7, now()
    FROM generate_series(1, ${STUDENT_COUNT}) s
  `);
  await exec(`
    WITH src AS (
      SELECT g - 1 AS i,
             1 + ((g - 1) / 500) AS lab_no,
             1 + ((g - 1) % 500) AS rank_no
      FROM generate_series(1, 5000) g
    )
    INSERT INTO "Leaderboard" (
      id, scope, "scopeId", period, "periodKey", "studentId", rank, points,
      "codingPoints", "assignmentPoints", "consistencyPoints",
      "easySolved", "mediumSolved", "hardSolved", "acceptanceRate", "computedAt"
    )
    SELECT ${sqlUuid("00000080", "(" + (2 * STUDENT_COUNT) + " + i + 1)")},
           'LAB', ${sqlUuid("00000030", "lab_no")}::text, 'ALL_TIME', 'all-time',
           ${sqlUuid("00000021", "rank_no")},
           rank_no, 3000 - rank_no, 1500 - (rank_no % 100), 150, 50,
           rank_no % 30, rank_no % 20, rank_no % 10, 0.7, now()
    FROM src
  `);

  await exec(`
    INSERT INTO "Announcement" (
      id, title, body, audience, priority, "publishedAt", "expiresAt",
      "createdById", "createdAt", "updatedAt"
    )
    SELECT ${sqlUuid("00000091", "g")},
           'Perf Announcement ' || g,
           'Synthetic announcement body for query plan review.',
           'ALL', 'NORMAL',
           now() - (((g % 200) + 1) || ' hours')::interval,
           CASE WHEN g % 2 = 0 THEN now() + (((g % 50) + 1) || ' days')::interval ELSE NULL END,
           ${sqlUuid("00000010", "1")},
           now(), now()
    FROM generate_series(1, ${ANNOUNCEMENT_COUNT}) g
  `);

  await exec(`
    INSERT INTO "Notification" (
      id, "userId", type, title, body, link, "readAt", "createdAt"
    )
    SELECT ${sqlUuid("00000090", "g")},
           ${sqlUuid("00000012", "((g - 1) / " + NOTIFICATIONS_PER_STUDENT + ") + 1")},
           'SYSTEM',
           'Performance notification ' || g,
           'Synthetic notification body for query plan review.',
           '/notifications',
           CASE WHEN g % 3 = 0 THEN NULL ELSE now() - ((g % 10) || ' days')::interval END,
           now() - ((g % 30) || ' days')::interval - ((g % 1440) || ' minutes')::interval
    FROM generate_series(1, ${STUDENT_COUNT * NOTIFICATIONS_PER_STUDENT}) g
  `);

  await exec(`
    INSERT INTO "AuditLog" (id, "actorId", "actorRole", action, "entityType", "entityId", metadata, "createdAt")
    SELECT ${sqlUuid("00000092", "g")},
           ${sqlUuid("00000010", "1")},
           'SUPER_ADMIN',
           'PERF_SEED',
           'Submission',
           g::text,
           '{}'::jsonb,
           now() - (g || ' minutes')::interval
    FROM generate_series(1, ${AUDIT_COUNT}) g
  `);

  await prisma.$executeRawUnsafe("ANALYZE");
}

interface ExplainPlanNode {
  "Node Type": string;
  "Relation Name"?: string;
  "Index Name"?: string;
  "Actual Rows"?: number;
  "Actual Total Time"?: number;
  Plans?: ExplainPlanNode[];
}

interface ExplainJson {
  Plan: ExplainPlanNode;
  "Planning Time": number;
  "Execution Time": number;
}

interface QuerySpec {
  name: string;
  category: string;
  sql: string;
  /** Tables where a full scan is expected by design (aggregate/rebuild queries). */
  expectedFullScanTables?: string[];
}

function buildQueries(): QuerySpec[] {
  const student1 = uuid("00000021", 1);
  const studentUser1 = uuid("00000012", 1);
  const lab1 = uuid("00000030", 1);
  const problem1 = uuid("00000040", 1);
  const problem2 = uuid("00000040", 2);
  const problem3 = uuid("00000040", 3);
  const submission1 = uuid("00000060", 1);
  const assignmentQuestion1 = uuid("00000051", 1);

  return [
    {
      name: "student.dashboard.recent_submissions",
      category: "dashboard",
      sql: `SELECT s.id, s.status, s.language, s."isRunOnly", s."submittedAt", s."completedAt", s."passedTests", s."totalTests"
FROM "Submission" s
WHERE s."studentId" = '${student1}'::uuid
ORDER BY s."submittedAt" DESC
LIMIT 8`,
    },
    {
      name: "student.dashboard.activity_14d",
      category: "dashboard",
      sql: `SELECT s."submittedAt", s.status
FROM "Submission" s
WHERE s."studentId" = '${student1}'::uuid
  AND s."isRunOnly" = false
  AND s."submittedAt" >= now() - interval '14 days'`,
    },
    {
      name: "student.dashboard.streak_accepted",
      category: "dashboard",
      sql: `SELECT s."completedAt"
FROM "Submission" s
WHERE s."studentId" = '${student1}'::uuid
  AND s."isRunOnly" = false
  AND s.status = 'ACCEPTED'
  AND s."completedAt" IS NOT NULL
ORDER BY s."completedAt" DESC
LIMIT 1000`,
    },
    {
      name: "student.dashboard.progress",
      category: "dashboard",
      sql: `SELECT sp.status, sp."problemId", p.difficulty
FROM "StudentProgress" sp
JOIN "Problem" p ON p.id = sp."problemId"
WHERE sp."studentId" = '${student1}'::uuid`,
    },
    {
      name: "student.dashboard.status_counts",
      category: "dashboard",
      sql: `SELECT s.status, count(*)
FROM "Submission" s
WHERE s."studentId" = '${student1}'::uuid AND s."isRunOnly" = false
GROUP BY s.status`,
    },
    {
      name: "student.dashboard.accepted_assignment_questions",
      category: "dashboard",
      sql: `SELECT s."assignmentQuestionId"
FROM "Submission" s
WHERE s."studentId" = '${student1}'::uuid
  AND s."isRunOnly" = false
  AND s.status = 'ACCEPTED'
  AND s."assignmentQuestionId" IS NOT NULL`,
    },
    {
      name: "student.dashboard.accessible_problems",
      category: "dashboard",
      sql: `SELECT p.id, p.slug, p.title
FROM "Problem" p
WHERE p.status = 'PUBLISHED'
  AND (p.visibility = 'PUBLIC' OR p.id IN ('${problem1}'::uuid, '${problem2}'::uuid, '${problem3}'::uuid))
ORDER BY p.title ASC`,
    },
    {
      name: "student.submissions.page",
      category: "submissions",
      sql: `SELECT s.id, s.status, s.language, s."isRunOnly", s."submittedAt", s."passedTests", s."totalTests"
FROM "Submission" s
WHERE s."studentId" = '${student1}'::uuid AND s."isRunOnly" = false
ORDER BY s."submittedAt" DESC
LIMIT 20 OFFSET 0`,
    },
    {
      name: "student.submissions.count",
      category: "submissions",
      sql: `SELECT count(*)
FROM "Submission" s
WHERE s."studentId" = '${student1}'::uuid AND s."isRunOnly" = false`,
    },
    {
      name: "student.submission_detail.results",
      category: "submissions",
      sql: `SELECT r."order", r.verdict, r."isHiddenSnapshot", r."testCaseId", r.stdout, r.stderr
FROM "SubmissionResult" r
WHERE r."submissionId" = '${submission1}'::uuid
ORDER BY r."order" ASC`,
    },
    {
      // Exact Prisma LEFT JOIN + OR shape emitted for
      // listTeacherSubmissions (labId OR assignmentQuestion.assignment.labId).
      name: "teacher.submissions.scoped_page",
      category: "submissions",
      sql: `SELECT "public"."Submission"."id"
FROM "public"."Submission"
LEFT JOIN "public"."AssignmentQuestion" AS "j0" ON ("j0"."id") = ("public"."Submission"."assignmentQuestionId")
LEFT JOIN "public"."Assignment" AS "j1" ON ("j1"."id") = ("j0"."assignmentId")
WHERE ("public"."Submission"."labId" = '${lab1}'::uuid OR ("j1"."labId" = '${lab1}'::uuid AND ("j1"."id" IS NOT NULL) AND ("j0"."id" IS NOT NULL)))
ORDER BY "public"."Submission"."submittedAt" DESC, "public"."Submission"."id" DESC
LIMIT 20 OFFSET 0`,
    },
    {
      // Filtered count aggregates every matching row, so a full scan/hash join
      // is expected at this scale (measured ~32 ms / 120k rows before and after
      // the timeline index; the index is justified by the paginated page read).
      name: "teacher.submissions.scoped_count",
      category: "submissions",
      expectedFullScanTables: ["Submission"],
      sql: `SELECT count(*)
FROM "public"."Submission"
LEFT JOIN "public"."AssignmentQuestion" AS "j0" ON ("j0"."id") = ("public"."Submission"."assignmentQuestionId")
LEFT JOIN "public"."Assignment" AS "j1" ON ("j1"."id") = ("j0"."assignmentId")
WHERE ("public"."Submission"."labId" = '${lab1}'::uuid OR ("j1"."labId" = '${lab1}'::uuid AND ("j1"."id" IS NOT NULL) AND ("j0"."id" IS NOT NULL)))`,
    },
    {
      name: "teacher.submissions.by_assignment_question",
      category: "submissions",
      sql: `SELECT s.id, s.status, s."submittedAt"
FROM "Submission" s
WHERE s."assignmentQuestionId" = '${assignmentQuestion1}'::uuid
ORDER BY s."submittedAt" DESC
LIMIT 20`,
    },
    {
      name: "teacher.analytics.lab_submissions",
      category: "submissions",
      sql: `SELECT s.id, s."studentId", s."assignmentQuestionId", s.status, s."submittedAt"
FROM "Submission" s
WHERE s."isRunOnly" = false
  AND s."assignmentQuestionId" IN (
    SELECT q.id FROM "AssignmentQuestion" q WHERE q."assignmentId" IN (SELECT a.id FROM "Assignment" a WHERE a."labId" = '${lab1}'::uuid)
  )`,
    },
    {
      name: "leaderboard.snapshot.page",
      category: "leaderboard",
      sql: `SELECT l.rank, l.points, l."codingPoints", l."assignmentPoints", l."consistencyPoints",
       l."easySolved", l."mediumSolved", l."hardSolved", l."acceptanceRate", l."computedAt", l."studentId"
FROM "Leaderboard" l
WHERE l.scope = 'COLLEGE' AND l."scopeId" = 'college' AND l.period = 'ALL_TIME' AND l."periodKey" = 'all-time'
ORDER BY l.rank ASC, l."studentId" ASC
LIMIT 100`,
    },
    {
      name: "leaderboard.snapshot.count",
      category: "leaderboard",
      sql: `SELECT count(*)
FROM "Leaderboard" l
WHERE l.scope = 'COLLEGE' AND l."scopeId" = 'college' AND l.period = 'ALL_TIME' AND l."periodKey" = 'all-time'`,
    },
    {
      name: "leaderboard.rebuild.submissions",
      category: "leaderboard",
      expectedFullScanTables: ["Submission"],
      sql: `SELECT "studentId", "problemId", status, "submittedAt", "completedAt"
FROM "Submission"
WHERE "isRunOnly" = false`,
    },
    {
      name: "leaderboard.rebuild.grades",
      category: "leaderboard",
      expectedFullScanTables: ["AssignmentGrade"],
      sql: `SELECT g."assignmentId", g."studentId", g."finalScore", g.status
FROM "AssignmentGrade" g
JOIN "Assignment" a ON a.id = g."assignmentId"
WHERE a.status IN ('PUBLISHED','ARCHIVED')`,
    },
    {
      name: "leaderboard.rebuild.enrollments",
      category: "leaderboard",
      expectedFullScanTables: ["LabEnrollment"],
      sql: `SELECT e."labId", e."studentId"
FROM "LabEnrollment" e
WHERE e.status = 'ACTIVE'`,
    },
    {
      name: "leaderboard.rebuild.students",
      category: "leaderboard",
      expectedFullScanTables: ["Student", "User"],
      sql: `SELECT s.id, s."studentId", s."rollNumber", u.name
FROM "Student" s
JOIN "User" u ON u.id = s."userId"
WHERE u."deletedAt" IS NULL
ORDER BY s."studentId" ASC`,
    },
    {
      name: "admin.analytics.submissions",
      category: "analytics",
      expectedFullScanTables: ["Submission"],
      sql: `SELECT
  count(*)::int AS "total",
  count(*) FILTER (WHERE status = 'ACCEPTED')::int AS "accepted",
  count(*) FILTER (WHERE status IN ('PENDING', 'RUNNING'))::int AS "pending",
  max("submittedAt") AS "lastSubmittedAt",
  count(*) FILTER (
    WHERE "submittedAt" >= '2026-12-21 00:00:00'::timestamp
      AND "submittedAt" < '2026-12-28 00:00:00'::timestamp
  )::int AS "weeklySubmissions",
  count(*) FILTER (
    WHERE "submittedAt" >= '2026-12-21 00:00:00'::timestamp
      AND "submittedAt" < '2026-12-28 00:00:00'::timestamp
      AND status = 'ACCEPTED'
  )::int AS "weeklyAccepted",
  count(DISTINCT "studentId") FILTER (
    WHERE "submittedAt" >= '2026-12-21 00:00:00'::timestamp
      AND "submittedAt" < '2026-12-28 00:00:00'::timestamp
  )::int AS "weeklyActiveStudents",
  count(*) FILTER (
    WHERE "submittedAt" >= '2026-12-01 00:00:00'::timestamp
      AND "submittedAt" < '2027-01-01 00:00:00'::timestamp
  )::int AS "monthlySubmissions",
  count(*) FILTER (
    WHERE "submittedAt" >= '2026-12-01 00:00:00'::timestamp
      AND "submittedAt" < '2027-01-01 00:00:00'::timestamp
      AND status = 'ACCEPTED'
  )::int AS "monthlyAccepted",
  count(DISTINCT "studentId") FILTER (
    WHERE "submittedAt" >= '2026-12-01 00:00:00'::timestamp
      AND "submittedAt" < '2027-01-01 00:00:00'::timestamp
  )::int AS "monthlyActiveStudents"
FROM "Submission"
WHERE "isRunOnly" = false`,
    },
    {
      name: "admin.analytics.trend",
      category: "analytics",
      expectedFullScanTables: ["Submission"],
      sql: `SELECT
  to_char(
    ("submittedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata',
    'YYYY-MM-DD'
  ) AS "date",
  count(*)::int AS "submissions",
  count(*) FILTER (WHERE status = 'ACCEPTED')::int AS "accepted"
FROM "Submission"
WHERE "isRunOnly" = false
  AND "submittedAt" >= '2026-11-26 00:00:00'::timestamp
  AND "submittedAt" < '2026-12-26 00:00:00'::timestamp
GROUP BY 1`,
    },
    {
      name: "admin.analytics.lab_submissions",
      category: "analytics",
      expectedFullScanTables: ["Submission"],
      sql: `SELECT
  COALESCE(a."labId", s."labId") AS "labId",
  count(*)::int AS "submissions",
  count(*) FILTER (WHERE s.status = 'ACCEPTED')::int AS "accepted"
FROM "Submission" s
LEFT JOIN "AssignmentQuestion" aq ON aq.id = s."assignmentQuestionId"
LEFT JOIN "Assignment" a ON a.id = aq."assignmentId"
WHERE s."isRunOnly" = false
GROUP BY 1`,
    },
    {
      name: "admin.analytics.department_submissions",
      category: "analytics",
      // Student/User are small dimension tables joined to every submission.
      expectedFullScanTables: ["Submission", "Student", "User"],
      sql: `SELECT
  st."departmentId" AS "departmentId",
  count(*)::int AS "submissions",
  count(*) FILTER (WHERE s.status = 'ACCEPTED')::int AS "accepted"
FROM "Submission" s
JOIN "Student" st ON st.id = s."studentId"
JOIN "User" u ON u.id = st."userId"
WHERE s."isRunOnly" = false AND u."deletedAt" IS NULL
GROUP BY 1`,
    },
    {
      name: "admin.analytics.grade_stats",
      category: "analytics",
      expectedFullScanTables: ["AssignmentGrade"],
      sql: `WITH totals AS (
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
GROUP BY a."labId"`,
    },
    {
      name: "admin.analytics.completed_grades",
      category: "analytics",
      expectedFullScanTables: ["AssignmentGrade"],
      sql: `SELECT g."assignmentId", g."studentId"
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
WHERE a.status IN ('PUBLISHED', 'ARCHIVED')`,
    },
    {
      name: "admin.analytics.recent_audit",
      category: "analytics",
      sql: `SELECT id, action, "entityType", "createdAt"
FROM "AuditLog"
ORDER BY "createdAt" DESC
LIMIT 8`,
    },
    {
      name: "admin.analytics.active_announcements",
      category: "analytics",
      sql: `SELECT count(*)
FROM "Announcement"
WHERE "publishedAt" <= now()
  AND ("expiresAt" IS NULL OR "expiresAt" > now())`,
    },
    {
      name: "notifications.list.page",
      category: "notifications",
      sql: `SELECT id, type, title, body, link, "readAt", "createdAt"
FROM "Notification"
WHERE "userId" = '${studentUser1}'::uuid
ORDER BY "createdAt" DESC, id DESC
LIMIT 20 OFFSET 0`,
    },
    {
      name: "notifications.unread_count",
      category: "notifications",
      sql: `SELECT count(*)
FROM "Notification"
WHERE "userId" = '${studentUser1}'::uuid AND "readAt" IS NULL`,
    },
    {
      name: "notifications.unread_page",
      category: "notifications",
      sql: `SELECT id, type, title, body, link, "readAt", "createdAt"
FROM "Notification"
WHERE "userId" = '${studentUser1}'::uuid AND "readAt" IS NULL
ORDER BY "createdAt" DESC, id DESC
LIMIT 20 OFFSET 0`,
    },
    {
      name: "student.problem.workspace",
      category: "dashboard",
      sql: `SELECT p.id, p.slug, p.title, p.description, p.difficulty, p.visibility,
       p."timeLimitMs", p."memoryLimitKb"
FROM "Problem" p
WHERE p.slug = 'perf-problem-1' AND p.status = 'PUBLISHED'`,
    },
    {
      name: "student.problem.test_cases_visible",
      category: "dashboard",
      sql: `SELECT t.id, t.input, t."expectedOutput", t.explanation, t."order"
FROM "TestCase" t
WHERE t."problemId" = '${problem1}'::uuid AND t."isHidden" = false
ORDER BY t."order" ASC`,
    },
    {
      name: "student.problem.hidden_count",
      category: "dashboard",
      sql: `SELECT count(*)
FROM "TestCase" t
WHERE t."problemId" = '${problem1}'::uuid AND t."isHidden" = true`,
    },
    {
      name: "teacher.scope.active_lab",
      category: "submissions",
      sql: `SELECT l.id, l.code, l.name
FROM "TeacherLabAssignment" a
JOIN "Lab" l ON l.id = a."labId"
WHERE a."teacherId" = ${sqlUuid("00000020", "1")} AND a."unassignedAt" IS NULL
ORDER BY a."assignedAt" DESC
LIMIT 1`,
    },
    {
      name: "student.access.enrollments",
      category: "dashboard",
      sql: `SELECT e."labId", e."batchId", e.status
FROM "LabEnrollment" e
WHERE e."studentId" = '${student1}'::uuid AND e.status = 'ACTIVE'`,
    },
    {
      name: "student.grades.list",
      category: "dashboard",
      sql: `SELECT g."assignmentId", g.status, g."finalScore", g."finalizedAt", g.feedback
FROM "AssignmentGrade" g
WHERE g."studentId" = '${student1}'::uuid
ORDER BY g."updatedAt" DESC`,
    },
  ];
}

function flattenPlan(node: ExplainPlanNode, depth = 0): Array<ExplainPlanNode & { depth: number }> {
  const result: Array<ExplainPlanNode & { depth: number }> = [{ ...node, depth }];
  for (const child of node.Plans ?? []) {
    result.push(...flattenPlan(child, depth + 1));
  }
  return result;
}

function extractInfo(plan: ExplainPlanNode) {
  const nodes = flattenPlan(plan);
  const indexes = [
    ...new Set(
      nodes
        .map((node) => node["Index Name"])
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  const seqScans = nodes
    .filter((node) => node["Node Type"] === "Seq Scan" && node["Relation Name"])
    .map((node) => ({
      relation: node["Relation Name"]!,
      rows: node["Actual Rows"] ?? 0,
      timeMs: Number((node["Actual Total Time"] ?? 0).toFixed(3)),
    }));
  return { indexes, seqScans };
}

interface PlanResult {
  name: string;
  category: string;
  executionMs: number;
  planningMs: number;
  topNode: string;
  indexes: string[];
  seqScans: Array<{ relation: string; rows: number; timeMs: number }>;
  expectedFullScanTables: string[];
  unexpectedLargeSeqScans: Array<{ relation: string; rows: number; timeMs: number }>;
  plan: ExplainJson;
}

async function explainQuery(spec: QuerySpec): Promise<PlanResult> {
  const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
    `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${spec.sql}`,
  );
  const raw = rows[0]?.["QUERY PLAN"];
  const parsed: ExplainJson[] =
    typeof raw === "string" ? (JSON.parse(raw) as ExplainJson[]) : (raw as ExplainJson[]);
  const plan = parsed[0]!;
  const { indexes, seqScans } = extractInfo(plan.Plan);
  const expected = new Set(spec.expectedFullScanTables ?? []);
  const unexpectedLargeSeqScans = seqScans.filter(
    (scan) => scan.rows > 1000 && !expected.has(scan.relation),
  );
  return {
    name: spec.name,
    category: spec.category,
    executionMs: Number(plan["Execution Time"].toFixed(3)),
    planningMs: Number(plan["Planning Time"].toFixed(3)),
    topNode: plan.Plan["Node Type"],
    indexes,
    seqScans,
    expectedFullScanTables: spec.expectedFullScanTables ?? [],
    unexpectedLargeSeqScans,
    plan,
  };
}

function printSummary(results: PlanResult[]): void {
  console.log("\nQuery plan summary (EXPLAIN ANALYZE, BUFFERS):\n");
  const header = [
    "Query".padEnd(52),
    "Exec ms".padStart(9),
    "Plan ms".padStart(8),
    "Seq scans".padEnd(30),
    "Indexes",
  ].join(" | ");
  console.log(header);
  console.log("-".repeat(header.length + 40));
  for (const result of results) {
    const seq = result.seqScans.length
      ? result.seqScans
          .map((scan) => `${scan.relation}(${scan.rows} rows)`)
          .join(", ")
      : "-";
    console.log(
      [
        result.name.padEnd(52),
        result.executionMs.toFixed(2).padStart(9),
        result.planningMs.toFixed(2).padStart(8),
        seq.slice(0, 30 - (seq.length > 30 ? 1 : 0)).padEnd(30) + (seq.length > 30 ? "…" : ""),
        result.indexes.join(", ") || "-",
      ].join(" | "),
    );
  }

  const unexpected = results.flatMap((result) =>
    result.unexpectedLargeSeqScans.map((scan) => ({ query: result.name, ...scan })),
  );
  console.log("\nUnexpected sequential scans on large unindexed/expected paths:");
  if (unexpected.length === 0) {
    console.log("  none");
  } else {
    for (const item of unexpected) {
      console.log(`  - ${item.query}: Seq Scan on ${item.relation} (${item.rows} rows, ${item.timeMs} ms)`);
    }
  }
}

async function main(): Promise<void> {
  const started = Date.now();
  console.log(
    `Query-plan review against database "${databaseName}" ` +
      `(students=${STUDENT_COUNT}, problems=${PROBLEM_COUNT}, submissions=${SUBMISSION_COUNT})`,
  );

  console.log("1/3 Truncating disposable test/perf database...");
  await truncateApplicationTables();

  console.log("2/3 Seeding synthetic dataset...");
  const seedStarted = Date.now();
  await seedData();
  console.log(`    seeded in ${((Date.now() - seedStarted) / 1000).toFixed(1)}s`);

  console.log("3/3 Running EXPLAIN (ANALYZE, BUFFERS) for representative queries...");
  const specs = buildQueries();
  const results: PlanResult[] = [];
  for (const spec of specs) {
    results.push(await explainQuery(spec));
  }

  printSummary(results);

  const counts = await prisma.$queryRawUnsafe<Array<Record<string, bigint>>>(
    `SELECT
       (SELECT count(*) FROM "Submission") AS submissions,
       (SELECT count(*) FROM "SubmissionResult") AS results,
       (SELECT count(*) FROM "StudentProgress") AS progress,
       (SELECT count(*) FROM "AssignmentGrade") AS grades,
       (SELECT count(*) FROM "Leaderboard") AS leaderboards,
       (SELECT count(*) FROM "Notification") AS notifications,
       (SELECT count(*) FROM "AuditLog") AS audit_logs`,
  );
  const rowCounts = Object.fromEntries(
    Object.entries(counts[0] ?? {}).map(([key, value]) => [key, Number(value)]),
  );
  console.log("\nSeeded row counts:", JSON.stringify(rowCounts));

  const jsonOut = process.env.PERF_JSON_OUT?.trim();
  if (jsonOut) {
    const target = resolve(jsonOut);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          database: databaseName,
          scale: {
            students: STUDENT_COUNT,
            problems: PROBLEM_COUNT,
            submissions: SUBMISSION_COUNT,
          },
          rowCounts,
          durationMs: Date.now() - started,
          results: results.map((result) => ({
            name: result.name,
            category: result.category,
            executionMs: result.executionMs,
            planningMs: result.planningMs,
            topNode: result.topNode,
            indexes: result.indexes,
            seqScans: result.seqScans,
            expectedFullScanTables: result.expectedFullScanTables,
            unexpectedLargeSeqScans: result.unexpectedLargeSeqScans,
          })),
        },
        null,
        2,
      ),
    );
    console.log(`Wrote JSON results to ${target}`);
  }

  console.log(`\nDone in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
