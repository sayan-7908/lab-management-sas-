import "dotenv/config";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { Leaderboard, Prisma, SystemSetting } from "@prisma/client";
import { hashPassword } from "../src/server/auth/password";
import { disconnectRedis, getRedis } from "../src/server/cache/redis";
import { prisma } from "../src/server/db/prisma";
import { closeSubmissionQueue } from "../src/server/queue/submissions";

/**
 * End-to-end HTTP smoke test. Runs against an already-running server
 * (`npm run build && npm run start`, then `npm run smoke`) and the seeded
 * development database. It creates one throwaway student account for the
 * admin-reset and forced-password-change flow and removes it afterwards.
 */

const baseUrl = (
  process.env.SMOKE_BASE_URL ??
  process.env.NEXTAUTH_URL ??
  "http://localhost:3000"
).replace(/\/+$/, "");

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(
      `Smoke test requires ${name}. Load .env or export the seed credentials first.`,
    );
    process.exit(1);
  }
  return value;
}

const adminEmail = requireEnv("SEED_ADMIN_EMAIL");
const adminPassword = requireEnv("SEED_ADMIN_PASSWORD");
const demoPassword = requireEnv("SEED_DEMO_PASSWORD");

const TEACHER_EMAIL = "teacher@collegecodehub.local";
const STUDENT_EMAIL = "student@collegecodehub.local";
const ORIGINAL_PASSWORD = "Original#Pass123";
const NEW_PASSWORD = "Smoke#NewPass456";

function randomSmokeIp(): string {
  const octet = () => 1 + Math.floor(Math.random() * 254);
  return `10.${octet()}.${octet()}.${octet()}`;
}

function hashIdentifier(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function getSetCookies(headers: Headers): string[] {
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

class CookieJar {
  private readonly cookies = new Map<string, string>();

  capture(response: Response): void {
    for (const raw of getSetCookies(response.headers)) {
      const pair = raw.split(";", 1)[0] ?? "";
      const separator = pair.indexOf("=");
      if (separator <= 0) continue;
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      if (!value || /max-age=0/i.test(raw)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  header(): string {
    return [...this.cookies.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }

  has(name: string): boolean {
    return this.cookies.has(name);
  }
}

interface JsonEnvelope<T> {
  data: T;
  meta?: Record<string, unknown>;
}

interface ErrorEnvelope {
  error: { code: string; message: string; details?: unknown };
  requestId?: string;
}

class HttpClient {
  readonly jar = new CookieJar();

  constructor(
    private readonly origin: string,
    private readonly ip: string,
  ) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("x-forwarded-for", this.ip);
    if (!headers.has("user-agent")) {
      headers.set("user-agent", "CollegeCodeHubSmoke/1.0");
    }
    const cookie = this.jar.header();
    if (cookie) headers.set("cookie", cookie);

    const response = await fetch(new URL(path, this.origin), {
      ...init,
      headers,
      redirect: init.redirect ?? "manual",
    });
    this.jar.capture(response);
    return response;
  }

  async login(email: string, password: string): Promise<boolean> {
    const csrfResponse = await this.request("/api/auth/csrf");
    const csrfPayload = (await csrfResponse.json()) as { csrfToken?: string };
    assert.equal(csrfResponse.status, 200, "GET /api/auth/csrf should succeed");
    assert.ok(csrfPayload.csrfToken, "CSRF token must be returned");

    const form = new URLSearchParams({
      csrfToken: csrfPayload.csrfToken,
      email,
      password,
      callbackUrl: `${this.origin}/`,
      json: "true",
    });
    const response = await this.request("/api/auth/callback/credentials", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const payload = (await response.json()) as { url?: string };
    if (response.status >= 400 || (payload.url ?? "").includes("error=")) {
      return false;
    }

    const sessionResponse = await this.request("/api/auth/session");
    const session = (await sessionResponse.json()) as {
      user?: { email?: string };
    };
    return session.user?.email?.toLowerCase() === email.toLowerCase();
  }

  async logout(): Promise<Response> {
    const csrfResponse = await this.request("/api/auth/csrf");
    const csrfPayload = (await csrfResponse.json()) as { csrfToken?: string };
    assert.equal(csrfResponse.status, 200, "GET /api/auth/csrf should succeed");
    assert.ok(csrfPayload.csrfToken, "CSRF token must be returned");

    const form = new URLSearchParams({
      csrfToken: csrfPayload.csrfToken,
      callbackUrl: `${this.origin}/login`,
      json: "true",
    });
    return this.request("/api/auth/signout", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
  }
}

async function readBody(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

async function expectStatus(
  response: Response,
  expected: number | number[],
  label: string,
): Promise<string> {
  const body = await readBody(response);
  const allowed = Array.isArray(expected) ? expected : [expected];
  assert.ok(
    allowed.includes(response.status),
    `${label}: expected HTTP ${allowed.join("/")}, received ${response.status}. Body: ${body.slice(0, 300)}`,
  );
  return body;
}

async function expectRedirect(
  response: Response,
  expectedPathname: string,
  label: string,
): Promise<URL> {
  const body = await readBody(response);

  let target: string | null = null;
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    target = response.headers.get("location");
    assert.ok(target, `${label}: redirect must include a Location header`);
  } else if (response.status === 200) {
    // Next.js streams a redirect as a metadata refresh when a Suspense
    // boundary (for example app/loading.tsx) has already started rendering.
    const metaMatch =
      body.match(
        /<meta[^>]+id="__next-page-redirect"[^>]+content="\d+;url=([^"]+)"/,
      ) ??
      body.match(
        /<meta[^>]+http-equiv="refresh"[^>]+content="\d+;url=([^"]+)"/,
      );
    target = metaMatch?.[1]?.replaceAll("&amp;", "&") ?? null;
    if (!target) {
      const escaped = expectedPathname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      assert.match(
        body,
        new RegExp(`NEXT_REDIRECT[^"\\\\]*;${escaped}`),
        `${label}: expected redirect to ${expectedPathname}, received 200 without a redirect marker. Body: ${body.slice(0, 300)}`,
      );
      return new URL(expectedPathname, baseUrl);
    }
  } else {
    assert.fail(
      `${label}: expected redirect, received ${response.status}. Body: ${body.slice(0, 300)}`,
    );
  }

  const url = new URL(target, baseUrl);
  assert.equal(url.pathname, expectedPathname, `${label}: unexpected redirect target`);
  return url;
}

async function loginOrThrow(
  client: HttpClient,
  email: string,
  password: string,
  label: string,
): Promise<void> {
  const ok = await client.login(email, password);
  assert.ok(ok, `${label}: login should succeed`);
}

async function cleanupThrowawayUser(
  userId: string | undefined,
  email: string,
): Promise<void> {
  if (!userId) return;
  try {
    await prisma.$executeRaw`
      DELETE FROM "AuditLog"
      WHERE "actorId" = ${userId}::uuid
         OR "entityId" = ${userId}::text
         OR metadata->>'email' = ${email}::text
         OR metadata->>'targetEmail' = ${email}::text
    `;
    await prisma.user.deleteMany({ where: { id: userId } });
  } catch (error) {
    console.warn(
      "Smoke cleanup warning:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function cleanupSmokeDepartment(
  departmentId: string | undefined,
): Promise<void> {
  if (!departmentId) return;
  try {
    await prisma.$executeRaw`
      DELETE FROM "AuditLog"
      WHERE "entityId" = ${departmentId}
    `;
    await prisma.department.deleteMany({ where: { id: departmentId } });
  } catch (error) {
    console.warn(
      "Smoke department cleanup warning:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function cleanupSmokeTeaching(
  assignmentIds: string[],
  problemIds: string[],
  auditLogIds: string[] = [],
): Promise<void> {
  if (
    assignmentIds.length === 0 &&
    problemIds.length === 0 &&
    auditLogIds.length === 0
  ) {
    return;
  }
  try {
    const [questions, testCases] = await Promise.all([
      assignmentIds.length === 0
        ? Promise.resolve([])
        : prisma.assignmentQuestion.findMany({
            where: { assignmentId: { in: assignmentIds } },
            select: { id: true },
          }),
      problemIds.length === 0
        ? Promise.resolve([])
        : prisma.testCase.findMany({
            where: { problemId: { in: problemIds } },
            select: { id: true },
          }),
    ]);
    const questionIds = questions.map((question) => question.id);
    const submissions = await prisma.submission.findMany({
      where: {
        OR: [
          ...(problemIds.length > 0
            ? [{ problemId: { in: problemIds } }]
            : []),
          ...(questionIds.length > 0
            ? [{ assignmentQuestionId: { in: questionIds } }]
            : []),
        ],
      },
      select: { id: true },
    });
    const submissionIds = submissions.map((submission) => submission.id);
    const grades =
      assignmentIds.length === 0
        ? []
        : await prisma.assignmentGrade.findMany({
            where: { assignmentId: { in: assignmentIds } },
            select: {
              id: true,
              questionGrades: { select: { id: true } },
            },
          });
    const gradeIds = grades.map((grade) => grade.id);
    const linkedQuestionGradeIds = grades.flatMap((grade) =>
      grade.questionGrades.map((questionGrade) => questionGrade.id),
    );
    const orphanQuestionGrades =
      questionIds.length === 0
        ? []
        : await prisma.questionGrade.findMany({
            where: {
              assignmentQuestionId: { in: questionIds },
              ...(gradeIds.length > 0
                ? { assignmentGradeId: { notIn: gradeIds } }
                : {}),
            },
            select: { id: true },
          });
    const questionGradeIds = [
      ...linkedQuestionGradeIds,
      ...orphanQuestionGrades.map((questionGrade) => questionGrade.id),
    ];
    const entityIds = [
      ...assignmentIds,
      ...problemIds,
      ...questionIds,
      ...testCases.map((testCase) => testCase.id),
      ...submissionIds,
      ...gradeIds,
      ...questionGradeIds,
    ];
    if (entityIds.length > 0 || auditLogIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            ...(entityIds.length > 0
              ? [{ entityId: { in: entityIds } }]
              : []),
            ...(auditLogIds.length > 0
              ? [{ id: { in: auditLogIds } }]
              : []),
          ],
        },
      });
    }
    if (gradeIds.length > 0 || questionGradeIds.length > 0) {
      await prisma.marksAdjustment.deleteMany({
        where: {
          OR: [
            ...(gradeIds.length > 0
              ? [{ assignmentGradeId: { in: gradeIds } }]
              : []),
            ...(questionGradeIds.length > 0
              ? [{ questionGradeId: { in: questionGradeIds } }]
              : []),
          ],
        },
      });
    }
    if (gradeIds.length > 0) {
      await prisma.assignmentGrade.deleteMany({
        where: { id: { in: gradeIds } },
      });
    }
    if (questionGradeIds.length > 0) {
      await prisma.questionGrade.deleteMany({
        where: { id: { in: questionGradeIds } },
      });
    }
    const progressFilters = [
      ...(problemIds.length > 0
        ? [{ problemId: { in: problemIds } }]
        : []),
      ...(submissionIds.length > 0
        ? [{ bestSubmissionId: { in: submissionIds } }]
        : []),
    ];
    if (progressFilters.length > 0) {
      await prisma.studentProgress.deleteMany({
        where: { OR: progressFilters },
      });
    }
    if (submissionIds.length > 0) {
      await prisma.submissionResult.deleteMany({
        where: { submissionId: { in: submissionIds } },
      });
      await prisma.submission.deleteMany({
        where: { id: { in: submissionIds } },
      });
    }
    if (assignmentIds.length > 0) {
      await prisma.assignment.deleteMany({
        where: { id: { in: assignmentIds } },
      });
    }
    if (problemIds.length > 0) {
      await prisma.problem.deleteMany({
        where: { id: { in: problemIds } },
      });
    }
  } catch (error) {
    console.warn(
      "Smoke teaching cleanup warning:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function cleanupSmokePhase6(args: {
  weightsBackup: SystemSetting | null;
  leaderboardBackup: Leaderboard[];
  notificationPrefix: string;
  baselineUnreadNotificationIds: string[];
  auditLogIds: string[];
}): Promise<void> {
  const {
    weightsBackup,
    leaderboardBackup,
    notificationPrefix,
    baselineUnreadNotificationIds,
    auditLogIds,
  } = args;
  try {
    if (weightsBackup) {
      await prisma.systemSetting.upsert({
        where: { key: "leaderboard.weights" },
        update: {
          value: weightsBackup.value as Prisma.InputJsonValue,
          description: weightsBackup.description,
          updatedById: weightsBackup.updatedById,
          updatedAt: weightsBackup.updatedAt,
        },
        create: {
          id: weightsBackup.id,
          key: weightsBackup.key,
          value: weightsBackup.value as Prisma.InputJsonValue,
          description: weightsBackup.description,
          updatedById: weightsBackup.updatedById,
          createdAt: weightsBackup.createdAt,
          updatedAt: weightsBackup.updatedAt,
        },
      });
    } else {
      await prisma.systemSetting.deleteMany({
        where: { key: "leaderboard.weights" },
      });
    }
    // Leaderboard rows are derived snapshots. Restore the pre-smoke snapshot
    // state exactly so repeated smoke runs and manual snapshot rebuilds stay
    // undisturbed.
    await prisma.leaderboard.deleteMany({});
    if (leaderboardBackup.length > 0) {
      await prisma.leaderboard.createMany({ data: leaderboardBackup });
    }
    if (notificationPrefix) {
      await prisma.notification.deleteMany({
        where: { dedupeKey: { startsWith: notificationPrefix } },
      });
    }
    if (baselineUnreadNotificationIds.length > 0) {
      await prisma.notification.updateMany({
        where: {
          id: { in: baselineUnreadNotificationIds },
          readAt: { not: null },
        },
        data: { readAt: null },
      });
    }
    if (auditLogIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { id: { in: auditLogIds } },
      });
    }
    try {
      const redis = getRedis();
      const keys = await redis.keys("leaderboard:*");
      if (keys.length > 0) await redis.del(...keys);
    } catch {
      // Cache cleanup is best effort; PostgreSQL snapshots are restored above.
    }
  } catch (error) {
    console.warn(
      "Smoke Phase 6 cleanup warning:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function clearSmokeRateLimits(
  emails: string[],
  ip: string,
  userIds: string[],
): Promise<void> {
  try {
    const redis = getRedis();
    const keys = [
      `rl:login:ip:${ip}`,
      ...emails.map((email) => `rl:login:email:${hashIdentifier(email.toLowerCase().trim())}`),
      ...userIds.flatMap((id) => [
        `rl:password-change:user:${id}`,
        `rl:admin-reset:user:${id}`,
        `rl:submission:run:user:${id}`,
        `rl:submission:submit:user:${id}`,
      ]),
    ];
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  } catch (error) {
    console.warn(
      "Smoke rate-limit cleanup warning:",
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function main(): Promise<void> {
  const smokeIp = randomSmokeIp();
  const smokeSuffix = randomUUID().slice(0, 8);
  const throwawayEmail = `smoke+${smokeSuffix}@collegecodehub.local`;
  const originalPasswordHash = await hashPassword(ORIGINAL_PASSWORD);
  let throwawayUserId: string | undefined;
  let adminId: string | undefined;
  let smokeDepartmentId: string | undefined;
  let seedAssignmentId: string | undefined;
  let seedProblemId: string | undefined;
  let seedLabId: string | undefined;
  let smokeProblemId: string | undefined;
  let smokeProblemTitle = "";
  let smokeProblemSlug = "";
  let studentUserId: string | undefined;
  let smokeAssignmentId: string | undefined;
  let smokeAssignmentTitle = "";
  let smokeAssignmentQuestionId: string | undefined;
  let smokeDraftAssignmentId: string | undefined;
  let smokeStudentId: string | undefined;
  let teacherUserId: string | undefined;
  let phase6WeightsBackup: SystemSetting | null = null;
  let phase6LeaderboardBackup: Leaderboard[] = [];
  const smokeAssignmentIds: string[] = [];
  const smokeProblemIds: string[] = [];
  const smokeAuditLogIds: string[] = [];
  const baselineUnreadNotificationIds: string[] = [];
  const smokeNotificationPrefix = `smoke-phase6-${smokeSuffix}`;
  const smokeHiddenInput = `smoke-hidden-input-${smokeSuffix}\n`;
  const smokeHiddenOutput = `smoke-hidden-output-${smokeSuffix}\n`;
  const smokeHiddenResultSecret = `smoke-hidden-result-stdout-${smokeSuffix}`;
  const smokeVisibleResultStdout = `smoke-visible-result-stdout-${smokeSuffix}`;
  const smokeGradedStdout = `smoke-graded-stdout-${smokeSuffix}`;
  const smokeGradedStderr = `smoke-graded-stderr-${smokeSuffix}`;
  const smokeAdjustReason = `Smoke review adjustment ${smokeSuffix}`;
  const smokeFinalizeFeedback = `Finalized smoke feedback ${smokeSuffix}`;
  const smokeOverrideReason = `Super admin smoke override ${smokeSuffix}`;
  const smokeAdminAdjustReason = `Admin smoke marks override ${smokeSuffix}`;
  let passed = 0;

  async function step(name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      passed += 1;
      console.log(`  ✓ ${name}`);
    } catch (error) {
      console.error(`  ✗ ${name}`);
      throw error;
    }
  }

  console.log(`Running smoke test against ${baseUrl}`);

  try {
    phase6WeightsBackup = await prisma.systemSetting.findUnique({
      where: { key: "leaderboard.weights" },
    });
    phase6LeaderboardBackup = await prisma.leaderboard.findMany();
    const baselineUnread = await prisma.notification.findMany({
      where: {
        readAt: null,
        user: { email: { in: [STUDENT_EMAIL, TEACHER_EMAIL] } },
      },
      select: { id: true },
    });
    baselineUnreadNotificationIds.push(
      ...baselineUnread.map((notification) => notification.id),
    );

    const anonymous = new HttpClient(baseUrl, smokeIp);

    console.log("\nHealth, public pages, and unauthenticated guards");
    await step("health endpoint reports database and Redis up", async () => {
      const response = await anonymous.request("/api/v1/health");
      const body = await expectStatus(response, 200, "GET /api/v1/health");
      const payload = JSON.parse(body) as JsonEnvelope<{
        status: string;
        services: { database: string; redis: string };
      }>;
      assert.equal(payload.data.status, "ok");
      assert.equal(payload.data.services.database, "up");
      assert.equal(payload.data.services.redis, "up");
    });

    await step("login page renders for anonymous visitors", async () => {
      const response = await anonymous.request("/login");
      const body = await expectStatus(response, 200, "GET /login");
      assert.match(response.headers.get("content-type") ?? "", /text\/html/i);
      assert.match(body, /Welcome back/);
    });

    await step("root and protected pages redirect anonymous users to login", async () => {
      const rootResponse = await anonymous.request("/");
      await expectRedirect(rootResponse, "/login", "GET /");

      const adminPage = await anonymous.request("/admin/dashboard");
      const loginUrl = await expectRedirect(adminPage, "/login", "GET /admin/dashboard");
      assert.equal(loginUrl.searchParams.get("callbackUrl"), "/admin/dashboard");
    });

    await step("protected APIs return 401 JSON for anonymous users", async () => {
      const response = await anonymous.request("/api/v1/me");
      const body = await expectStatus(response, 401, "GET /api/v1/me");
      const payload = JSON.parse(body) as ErrorEnvelope;
      assert.equal(payload.error.code, "UNAUTHORIZED");
      assert.ok(payload.requestId);
    });

    await step("Phase 6 shared pages and APIs redirect or reject anonymous users", async () => {
      await expectRedirect(
        await anonymous.request("/notifications"),
        "/login",
        "GET /notifications anonymous",
      );
      await expectRedirect(
        await anonymous.request("/search"),
        "/login",
        "GET /search anonymous",
      );
      for (const path of [
        "/api/v1/search?q=Aarav",
        "/api/v1/notifications",
        "/api/v1/notifications/unread-count",
        "/api/v1/admin/leaderboards",
        "/api/v1/teacher/leaderboard",
        "/api/v1/student/leaderboard",
      ]) {
        const response = await anonymous.request(path);
        const body = await expectStatus(response, 401, `GET ${path} anonymous`);
        assert.equal(
          (JSON.parse(body) as ErrorEnvelope).error.code,
          "UNAUTHORIZED",
        );
      }
      const readAllAnon = await anonymous.request(
        "/api/v1/notifications/read-all",
        { method: "POST" },
      );
      const readAllAnonBody = await expectStatus(
        readAllAnon,
        401,
        "POST /api/v1/notifications/read-all anonymous",
      );
      assert.equal(
        (JSON.parse(readAllAnonBody) as ErrorEnvelope).error.code,
        "UNAUTHORIZED",
      );
    });

    console.log("\nInvalid credentials");
    await step("wrong password is rejected", async () => {
      const ok = await anonymous.login(adminEmail, "Definitely#Wrong123");
      assert.equal(ok, false, "wrong password must not create a session");
    });

    console.log("\nSuper admin dashboard and API");
    const adminClient = new HttpClient(baseUrl, smokeIp);
    await step("super admin signs in and loads /api/v1/me", async () => {
      await loginOrThrow(adminClient, adminEmail, adminPassword, "admin login");
      const response = await adminClient.request("/api/v1/me");
      const body = await expectStatus(response, 200, "GET /api/v1/me (admin)");
      const payload = JSON.parse(body) as JsonEnvelope<{
        id: string;
        role: string;
        mustChangePassword: boolean;
      }>;
      adminId = payload.data.id;
      assert.equal(payload.data.role, "SUPER_ADMIN");
      assert.equal(payload.data.mustChangePassword, false);
    });

    await step("admin pages render and login/root redirect to admin home", async () => {
      const dashboard = await adminClient.request("/admin/dashboard");
      const dashboardBody = await expectStatus(dashboard, 200, "GET /admin/dashboard");
      assert.match(dashboardBody, /Active labs/);
      assert.match(dashboardBody, /Password resets/);

      const profile = await adminClient.request("/admin/profile");
      await expectStatus(profile, 200, "GET /admin/profile");

      const root = await adminClient.request("/");
      await expectRedirect(root, "/admin/dashboard", "GET / as admin");

      const login = await adminClient.request("/login");
      await expectRedirect(login, "/admin/dashboard", "GET /login as admin");
    });

    await step("admin is redirected away from teacher and student dashboards", async () => {
      await expectRedirect(
        await adminClient.request("/teacher/dashboard"),
        "/admin/dashboard",
        "GET /teacher/dashboard as admin",
      );
      await expectRedirect(
        await adminClient.request("/student/dashboard"),
        "/admin/dashboard",
        "GET /student/dashboard as admin",
      );
    });

    console.log("\nSuper admin organization and lab management");

    await step("phase 2 admin pages render from live data", async () => {
      const pageChecks: Array<[string, string[]]> = [
        ["/admin/students", ["Students", "STU-2026-0001"]],
        ["/admin/teachers", ["Teachers", "TCH-0001"]],
        ["/admin/departments", ["Departments", "Computer Science and Engineering"]],
        ["/admin/academic-setup", ["Academic setup", "2026-2027"]],
        ["/admin/labs", ["Labs", "LAB-PROG-1", "LAB-NET-1"]],
        [
          "/admin/announcements",
          ["Announcements", "Welcome to the 2026-2027 academic session"],
        ],
        ["/admin/audit-logs", ["Audit logs"]],
        ["/admin/settings", ["System settings", "2026-2027"]],
        ["/admin/analytics", ["Analytics", "Department summary", "Lab utilization"]],
      ];
      for (const [path, markers] of pageChecks) {
        const response = await adminClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
      }

      const students = JSON.parse(
        await expectStatus(
          await adminClient.request("/api/v1/admin/students?q=STU-2026-0001"),
          200,
          "GET /api/v1/admin/students?q=STU-2026-0001",
        ),
      ) as JsonEnvelope<Array<{ id: string; studentId: string }>>;
      const student = students.data.find(
        (entry) => entry.studentId === "STU-2026-0001",
      );
      assert.ok(student, "seeded student should be listed");
      const studentPage = await adminClient.request(`/admin/students/${student.id}`);
      const studentBody = await expectStatus(
        studentPage,
        200,
        "GET /admin/students/[id]",
      );
      assert.match(studentBody, /Aarav Mehta/);
      assert.match(studentBody, /STU-2026-0001/);

      const teachers = JSON.parse(
        await expectStatus(
          await adminClient.request("/api/v1/admin/teachers?q=TCH-0001"),
          200,
          "GET /api/v1/admin/teachers?q=TCH-0001",
        ),
      ) as JsonEnvelope<Array<{ id: string; teacherId: string }>>;
      const teacher = teachers.data.find(
        (entry) => entry.teacherId === "TCH-0001",
      );
      assert.ok(teacher, "seeded teacher should be listed");
      const teacherPage = await adminClient.request(`/admin/teachers/${teacher.id}`);
      const teacherBody = await expectStatus(
        teacherPage,
        200,
        "GET /admin/teachers/[id]",
      );
      assert.match(teacherBody, /Dr\. Ananya Sharma/);
      assert.match(teacherBody, /TCH-0001/);

      const labs = JSON.parse(
        await expectStatus(
          await adminClient.request("/api/v1/admin/labs?q=LAB-PROG-1"),
          200,
          "GET /api/v1/admin/labs?q=LAB-PROG-1",
        ),
      ) as JsonEnvelope<Array<{ id: string; code: string }>>;
      const lab = labs.data.find((entry) => entry.code === "LAB-PROG-1");
      assert.ok(lab, "seeded active lab should be listed");
      const labPage = await adminClient.request(`/admin/labs/${lab.id}`);
      const labBody = await expectStatus(labPage, 200, "GET /admin/labs/[id]");
      assert.match(labBody, /Programming Lab I/);
      assert.match(labBody, /LAB-PROG-1/);
    });

    await step("admin management reads and analytics come from the database", async () => {
      const readJson = async <T>(path: string, label: string): Promise<T> => {
        const response = await adminClient.request(path);
        const body = await expectStatus(response, 200, label);
        return (JSON.parse(body) as JsonEnvelope<T>).data;
      };

      const departments = await readJson<Array<{ id: string; code: string }>>(
        "/api/v1/admin/departments",
        "GET departments",
      );
      assert.ok(departments.some((entry) => entry.code === "CSE"));
      assert.ok(departments.some((entry) => entry.code === "ECE"));

      const sessions = await readJson<
        Array<{ name: string; isActive: boolean }>
      >("/api/v1/admin/academic-sessions", "GET academic sessions");
      assert.ok(
        sessions.some((entry) => entry.name === "2026-2027" && entry.isActive),
      );

      const semesters = await readJson<unknown[]>(
        "/api/v1/admin/semesters",
        "GET semesters",
      );
      assert.ok(semesters.length >= 8, "seeded semesters should be returned");
      const batches = await readJson<unknown[]>(
        "/api/v1/admin/batches",
        "GET batches",
      );
      assert.ok(batches.length >= 2, "seeded batches should be returned");
      const courses = await readJson<unknown[]>(
        "/api/v1/admin/courses",
        "GET courses",
      );
      assert.ok(courses.length >= 2, "seeded courses should be returned");

      const announcements = await readJson<
        Array<{ title: string; audience: string }>
      >("/api/v1/admin/announcements", "GET announcements");
      assert.ok(
        announcements.some(
          (entry) =>
            entry.title === "Welcome to the 2026-2027 academic session" &&
            entry.audience === "ALL",
        ),
      );

      const auditLogs = await readJson<Array<{ action: string }>>(
        "/api/v1/admin/audit-logs?pageSize=5",
        "GET audit logs",
      );
      assert.ok(auditLogs.length > 0, "audit logs should be readable");

      const settings = await readJson<{
        collegeName: string;
        timezone: string;
        activeSessionName: string | null;
        sessions: unknown[];
      }>("/api/v1/admin/settings", "GET system settings");
      assert.ok(settings.collegeName.length > 0);
      assert.ok(settings.timezone.length > 0);
      assert.equal(settings.activeSessionName, "2026-2027");
      assert.ok(settings.sessions.length >= 2);

      const options = await readJson<{
        departments: unknown[];
        sessions: unknown[];
        teachers: unknown[];
        students: unknown[];
        labs: unknown[];
      }>("/api/v1/admin/options", "GET admin options");
      assert.ok(options.departments.length >= 2);
      assert.ok(options.sessions.length >= 2);
      assert.ok(options.students.length >= 1);
      assert.ok(options.labs.length >= 1);
      assert.ok(Array.isArray(options.teachers));

      const analytics = await readJson<{
        accounts: { students: { total: number } };
        labs: { active: number };
        departmentSummaries: Array<{ code: string }>;
        labSummaries: Array<{
          code: string;
          utilizationPercent: number;
        }>;
        submissions: {
          available: boolean;
          total: number;
          accepted: number;
          pending: number;
          runOnly: number;
          acceptanceRate: number;
          lastSubmittedAt: string | null;
        };
        activity: {
          timeZone: string;
          weekly: { submissions: number };
          monthly: { submissions: number };
        };
        submissionTrends: Array<{ date: string; submissions: number }>;
        departmentPerformance: Array<{ code: string }>;
        labPerformance: Array<{ code: string }>;
        rankings: {
          allTime: { entries: unknown[] };
          weekly: { entries: unknown[] };
          monthly: { entries: unknown[] };
        };
      }>("/api/v1/admin/analytics", "GET admin analytics");
      assert.ok(analytics.accounts.students.total >= 1);
      assert.ok(analytics.labs.active >= 1);
      assert.ok(
        analytics.departmentSummaries.some((entry) => entry.code === "CSE"),
      );
      const labSummary = analytics.labSummaries.find(
        (entry) => entry.code === "LAB-PROG-1",
      );
      assert.ok(labSummary, "lab summary should include LAB-PROG-1");
      assert.equal(typeof labSummary.utilizationPercent, "number");
      assert.equal(analytics.submissions.available, true);
      assert.equal(typeof analytics.submissions.total, "number");
      assert.equal(typeof analytics.submissions.pending, "number");
      assert.equal(typeof analytics.submissions.acceptanceRate, "number");
      assert.equal(analytics.activity.timeZone, "Asia/Kolkata");
      assert.equal(analytics.submissionTrends.length, 30);
      assert.ok(
        analytics.departmentPerformance.some((entry) => entry.code === "CSE"),
      );
      assert.ok(
        analytics.labPerformance.some((entry) => entry.code === "LAB-PROG-1"),
      );
      assert.ok(Array.isArray(analytics.rankings.allTime.entries));
      assert.ok(Array.isArray(analytics.rankings.weekly.entries));
      assert.ok(Array.isArray(analytics.rankings.monthly.entries));
    });

    await step("phase 3 admin assignment and problem bank pages use live data", async () => {
      const pageChecks: Array<[string, string[]]> = [
        ["/admin/assignments", ["Assignments", "Loops and Number Basics"]],
        ["/admin/assignments/new", ["Create assignment", "Assignment details"]],
        ["/admin/problems", ["Problem Bank", "Sum of Digits", "Reverse a String"]],
        ["/admin/problems/new", ["Create problem", "Problem details"]],
      ];
      for (const [path, markers] of pageChecks) {
        const response = await adminClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
      }

      const assignmentListBody = await expectStatus(
        await adminClient.request(
          "/api/v1/admin/assignments?q=Loops%20and%20Number%20Basics",
        ),
        200,
        "GET /api/v1/admin/assignments",
      );
      const assignmentList = JSON.parse(assignmentListBody) as JsonEnvelope<
        Array<{ id: string; title: string; status: string; labId: string }>
      >;
      const seededAssignment = assignmentList.data.find(
        (entry) => entry.title === "Loops and Number Basics",
      );
      assert.ok(seededAssignment, "seeded published assignment should be listed");
      assert.equal(seededAssignment.status, "PUBLISHED");
      seedAssignmentId = seededAssignment.id;
      seedLabId = seededAssignment.labId;

      const assignmentDetailBody = await expectStatus(
        await adminClient.request(
          `/api/v1/admin/assignments/${seedAssignmentId}`,
        ),
        200,
        "GET /api/v1/admin/assignments/[id]",
      );
      const assignmentDetail = (
        JSON.parse(assignmentDetailBody) as JsonEnvelope<{
          id: string;
          labId: string;
          questions: Array<{ problem: { title: string } }>;
        }>
      ).data;
      assert.equal(assignmentDetail.labId, seedLabId);
      assert.ok(
        assignmentDetail.questions.some(
          (question) => question.problem.title === "Sum of Digits",
        ),
        "seeded assignment should include Sum of Digits",
      );
      const assignmentPageBody = await expectStatus(
        await adminClient.request(`/admin/assignments/${seedAssignmentId}`),
        200,
        "GET /admin/assignments/[id]",
      );
      assert.match(assignmentPageBody, /Loops and Number Basics/);
      assert.match(assignmentPageBody, /Sum of Digits/);

      const problemListBody = await expectStatus(
        await adminClient.request("/api/v1/admin/problems?q=Sum%20of%20Digits"),
        200,
        "GET /api/v1/admin/problems",
      );
      const problemList = JSON.parse(problemListBody) as JsonEnvelope<
        Array<{ id: string; title: string; status: string; isLocked: boolean }>
      >;
      const seededProblem = problemList.data.find(
        (entry) => entry.title === "Sum of Digits",
      );
      assert.ok(seededProblem, "seeded problem should be listed");
      assert.equal(seededProblem.status, "PUBLISHED");
      assert.equal(seededProblem.isLocked, true);
      seedProblemId = seededProblem.id;

      const problemPageBody = await expectStatus(
        await adminClient.request(`/admin/problems/${seedProblemId}`),
        200,
        "GET /admin/problems/[id]",
      );
      assert.match(problemPageBody, /Sum of Digits/);
    });

    await step("CSV exports return safe downloadable files", async () => {
      const exportChecks: Array<[string, string[]]> = [
        [
          "/api/v1/admin/students/export",
          [
            "Student ID,Roll Number,Name",
            "STU-2026-0001",
            "student@collegecodehub.local",
          ],
        ],
        [
          "/api/v1/admin/teachers/export",
          ["Teacher ID,Name", "TCH-0001", "teacher@collegecodehub.local"],
        ],
        [
          "/api/v1/admin/labs/export",
          ["Lab Code,Name", "LAB-PROG-1", "LAB-NET-1"],
        ],
      ];
      for (const [path, markers] of exportChecks) {
        const response = await adminClient.request(path);
        assert.equal(response.status, 200, `GET ${path} should return HTTP 200`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/csv/i,
          `${path} should return text/csv`,
        );
        assert.match(
          response.headers.get("content-disposition") ?? "",
          /^attachment; filename=".+\.csv"$/,
          `${path} should return an attachment`,
        );
        const bytes = new Uint8Array(await response.arrayBuffer());
        assert.ok(
          bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
          `${path} should include a UTF-8 BOM`,
        );
        const body = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
      }
    });

    await step("admin mutations enforce CSRF/JSON and write audit history", async () => {
      const missingOrigin = await adminClient.request("/api/v1/admin/departments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: "SMK-NOORIGIN",
          name: "Smoke Missing Origin",
        }),
      });
      const missingOriginBody = await expectStatus(
        missingOrigin,
        403,
        "POST department without origin",
      );
      assert.equal(
        (JSON.parse(missingOriginBody) as ErrorEnvelope).error.code,
        "CSRF_ORIGIN_MISSING",
      );

      const wrongType = await adminClient.request("/api/v1/admin/departments", {
        method: "POST",
        headers: { origin: baseUrl, "content-type": "text/plain" },
        body: JSON.stringify({ code: "SMK-WRONGTYPE", name: "Smoke Wrong Type" }),
      });
      const wrongTypeBody = await expectStatus(
        wrongType,
        415,
        "POST department with text/plain",
      );
      assert.equal(
        (JSON.parse(wrongTypeBody) as ErrorEnvelope).error.code,
        "UNSUPPORTED_MEDIA_TYPE",
      );

      const code = `SMK-${randomUUID().slice(0, 8).toUpperCase()}`;
      const create = await adminClient.request("/api/v1/admin/departments", {
        method: "POST",
        headers: { origin: baseUrl, "content-type": "application/json" },
        body: JSON.stringify({ code, name: "Smoke Test Department" }),
      });
      const createBody = await expectStatus(create, 201, "create smoke department");
      const created = (JSON.parse(createBody) as JsonEnvelope<{
        id: string;
        code: string;
        name: string;
      }>).data;
      smokeDepartmentId = created.id;
      assert.equal(created.code, code);
      assert.equal(created.name, "Smoke Test Department");

      const update = await adminClient.request(
        `/api/v1/admin/departments/${created.id}`,
        {
          method: "PATCH",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({ name: "Smoke Test Department Updated" }),
        },
      );
      const updateBody = await expectStatus(update, 200, "update smoke department");
      const updated = (JSON.parse(updateBody) as JsonEnvelope<{
        name: string;
        isActive: boolean;
      }>).data;
      assert.equal(updated.name, "Smoke Test Department Updated");
      assert.equal(updated.isActive, true);

      const auditResponse = await adminClient.request(
        `/api/v1/admin/audit-logs?q=${encodeURIComponent(created.id)}&pageSize=20`,
      );
      const auditBody = await expectStatus(
        auditResponse,
        200,
        "GET audit logs for smoke department",
      );
      const auditEntries = (JSON.parse(auditBody) as JsonEnvelope<
        Array<{ action: string; entityId: string | null }>
      >).data.filter((entry) => entry.entityId === created.id);
      assert.ok(
        auditEntries.some((entry) => entry.action === "DEPARTMENT_CREATED"),
        "department creation should be audited",
      );
      assert.ok(
        auditEntries.some((entry) => entry.action === "DEPARTMENT_UPDATED"),
        "department update should be audited",
      );

      const remove = await adminClient.request(
        `/api/v1/admin/departments/${created.id}`,
        {
          method: "DELETE",
          headers: { origin: baseUrl },
        },
      );
      await expectStatus(remove, 200, "delete smoke department");

      const afterDelete = await adminClient.request("/api/v1/admin/departments");
      const afterDeleteBody = await expectStatus(
        afterDelete,
        200,
        "GET departments after delete",
      );
      const remaining = (JSON.parse(afterDeleteBody) as JsonEnvelope<
        Array<{ id: string }>
      >).data;
      assert.ok(
        !remaining.some((entry) => entry.id === created.id),
        "deleted smoke department should not be listed",
      );

      const deleteAudit = await adminClient.request(
        `/api/v1/admin/audit-logs?q=${encodeURIComponent(created.id)}&pageSize=20`,
      );
      const deleteAuditBody = await expectStatus(
        deleteAudit,
        200,
        "GET audit logs after department delete",
      );
      const deleteAuditEntries = (JSON.parse(deleteAuditBody) as JsonEnvelope<
        Array<{ action: string; entityId: string | null }>
      >).data.filter((entry) => entry.entityId === created.id);
      assert.ok(
        deleteAuditEntries.some((entry) => entry.action === "DEPARTMENT_DELETED"),
        "department deletion should be audited",
      );
    });

    await step("admin cannot reset another super admin's password", async () => {
      assert.ok(adminId, "admin id should be loaded");
      const response = await adminClient.request(
        "/api/v1/admin/users/reset-password",
        {
          method: "POST",
          headers: {
            origin: baseUrl,
            "content-type": "application/json",
          },
          body: JSON.stringify({ userId: adminId }),
        },
      );
      const body = await expectStatus(response, 403, "reset super admin password");
      const payload = JSON.parse(body) as ErrorEnvelope;
      assert.equal(payload.error.code, "TARGET_NOT_ALLOWED");
    });

    console.log("\nTeacher role");
    const teacherClient = new HttpClient(baseUrl, smokeIp);
    await step("teacher signs in, sees teacher pages, and is blocked from admin/student pages", async () => {
      await loginOrThrow(teacherClient, TEACHER_EMAIL, demoPassword, "teacher login");

      const me = await teacherClient.request("/api/v1/me");
      const meBody = await expectStatus(me, 200, "GET /api/v1/me (teacher)");
      const mePayload = JSON.parse(meBody) as JsonEnvelope<{
        id: string;
        role: string;
        teacher: { teacherId: string } | null;
      }>;
      teacherUserId = mePayload.data.id;
      assert.equal(mePayload.data.role, "TEACHER");
      assert.equal(mePayload.data.teacher?.teacherId, "TCH-0001");

      await expectStatus(
        await teacherClient.request("/teacher/dashboard"),
        200,
        "GET /teacher/dashboard as teacher",
      );
      await expectStatus(
        await teacherClient.request("/teacher/profile"),
        200,
        "GET /teacher/profile as teacher",
      );
      await expectRedirect(
        await teacherClient.request("/admin/dashboard"),
        "/teacher/dashboard",
        "GET /admin/dashboard as teacher",
      );
      await expectRedirect(
        await teacherClient.request("/student/dashboard"),
        "/teacher/dashboard",
        "GET /student/dashboard as teacher",
      );
    });

    await step("teacher cannot call the admin reset API", async () => {
      assert.ok(adminId, "admin id should be loaded");
      const response = await teacherClient.request(
        "/api/v1/admin/users/reset-password",
        {
          method: "POST",
          headers: {
            origin: baseUrl,
            "content-type": "application/json",
          },
          body: JSON.stringify({ userId: adminId }),
        },
      );
      const body = await expectStatus(response, 403, "teacher admin reset API");
      const payload = JSON.parse(body) as ErrorEnvelope;
      assert.equal(payload.error.code, "FORBIDDEN");
    });

    await step("teacher cannot read admin management APIs or pages", async () => {
      for (const path of [
        "/api/v1/admin/departments",
        "/api/v1/admin/students",
        "/api/v1/admin/labs",
        "/api/v1/admin/analytics",
        "/api/v1/admin/settings",
        "/api/v1/admin/students/export",
      ]) {
        const response = await teacherClient.request(path);
        const body = await expectStatus(response, 403, `GET ${path} as teacher`);
        assert.equal((JSON.parse(body) as ErrorEnvelope).error.code, "FORBIDDEN");
      }
      await expectRedirect(
        await teacherClient.request("/admin/labs"),
        "/teacher/dashboard",
        "GET /admin/labs as teacher",
      );
    });

    await step("teacher phase 3 pages render live scoped teaching data", async () => {
      assert.ok(seedAssignmentId, "seeded assignment id should be loaded");
      assert.ok(seedProblemId, "seeded problem id should be loaded");
      assert.ok(seedLabId, "seeded lab id should be loaded");

      const pageChecks: Array<[string, string[]]> = [
        ["/teacher/dashboard", ["Published assignments", "Question bank", "LAB-PROG-1"]],
        ["/teacher/lab", ["My Lab", "LAB-PROG-1"]],
        ["/teacher/students", ["Students", "STU-2026-0001"]],
        ["/teacher/assignments", ["Assignments", "Loops and Number Basics"]],
        [
          `/teacher/assignments/${seedAssignmentId}`,
          ["Loops and Number Basics", "Sum of Digits"],
        ],
        ["/teacher/problems", ["Question Bank", "Sum of Digits", "Reverse a String"]],
        [`/teacher/problems/${seedProblemId}`, ["Sum of Digits"]],
        ["/teacher/submissions", ["Submissions", "Loops and Number Basics"]],
      ];
      for (const [path, markers] of pageChecks) {
        const response = await teacherClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
      }
      await expectStatus(
        await teacherClient.request("/teacher/assignments/new"),
        200,
        "GET /teacher/assignments/new",
      );
      await expectStatus(
        await teacherClient.request("/teacher/problems/new"),
        200,
        "GET /teacher/problems/new",
      );

      const assignmentListBody = await expectStatus(
        await teacherClient.request(
          "/api/v1/teacher/assignments?q=Loops%20and%20Number%20Basics",
        ),
        200,
        "GET /api/v1/teacher/assignments",
      );
      const assignmentList = JSON.parse(assignmentListBody) as JsonEnvelope<
        Array<{ id: string; title: string; labId: string; status: string }>
      >;
      const seededAssignment = assignmentList.data.find(
        (entry) => entry.title === "Loops and Number Basics",
      );
      assert.ok(seededAssignment, "teacher should see the seeded assignment");
      assert.equal(seededAssignment.labId, seedLabId);
      assert.equal(seededAssignment.status, "PUBLISHED");

      const assignmentDetailBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/assignments/${seedAssignmentId}`,
        ),
        200,
        "GET /api/v1/teacher/assignments/[id]",
      );
      const assignmentDetail = (
        JSON.parse(assignmentDetailBody) as JsonEnvelope<{
          questions: Array<{ problem: { title: string } }>;
        }>
      ).data;
      assert.ok(
        assignmentDetail.questions.some(
          (question) => question.problem.title === "Sum of Digits",
        ),
      );

      const publishedProblemBody = await expectStatus(
        await teacherClient.request(
          "/api/v1/teacher/problems?q=Sum%20of%20Digits",
        ),
        200,
        "GET /api/v1/teacher/problems (published)",
      );
      const publishedProblems = JSON.parse(publishedProblemBody) as JsonEnvelope<
        Array<{ id: string; title: string; labId: string; isLocked: boolean }>
      >;
      const publishedProblem = publishedProblems.data.find(
        (entry) => entry.title === "Sum of Digits",
      );
      assert.ok(publishedProblem, "published seeded problem should be listed");
      assert.equal(publishedProblem.labId, seedLabId);
      assert.equal(publishedProblem.isLocked, true);

      const draftProblemBody = await expectStatus(
        await teacherClient.request(
          "/api/v1/teacher/problems?q=Reverse%20a%20String",
        ),
        200,
        "GET /api/v1/teacher/problems (draft)",
      );
      const draftProblems = JSON.parse(draftProblemBody) as JsonEnvelope<
        Array<{ title: string; status: string }>
      >;
      const draftProblem = draftProblems.data.find(
        (entry) => entry.title === "Reverse a String",
      );
      assert.ok(draftProblem, "draft seeded problem should be listed");
      assert.equal(draftProblem.status, "DRAFT");

      const studentRecord = await prisma.student.findFirst({
        where: { user: { email: STUDENT_EMAIL } },
        select: { id: true },
      });
      assert.ok(studentRecord, "seeded student profile should exist");
      const studentPageBody = await expectStatus(
        await teacherClient.request(`/teacher/students/${studentRecord.id}`),
        200,
        "GET /teacher/students/[id]",
      );
      assert.match(studentPageBody, /Aarav Mehta/);
      assert.match(studentPageBody, /Loops and Number Basics/);
    });

    await step("teacher creates a coding problem and assignment, publishes, and hits lock guards", async () => {
      assert.ok(seedLabId, "seeded lab id should be loaded");

      const missingOrigin = await teacherClient.request(
        "/api/v1/teacher/assignments",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: "Smoke Missing Origin Assignment",
            description: "Should be blocked by CSRF protection.",
            startAt: "2026-12-01T00:00:00.000Z",
            dueAt: "2027-02-01T18:00:00.000Z",
          }),
        },
      );
      const missingOriginBody = await expectStatus(
        missingOrigin,
        403,
        "POST teacher assignment without origin",
      );
      assert.equal(
        (JSON.parse(missingOriginBody) as ErrorEnvelope).error.code,
        "CSRF_ORIGIN_MISSING",
      );

      const wrongType = await teacherClient.request(
        "/api/v1/teacher/assignments",
        {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "text/plain" },
          body: JSON.stringify({
            title: "Smoke Wrong Type Assignment",
            description: "Should be blocked by JSON enforcement.",
            startAt: "2026-12-01T00:00:00.000Z",
            dueAt: "2027-02-01T18:00:00.000Z",
          }),
        },
      );
      const wrongTypeBody = await expectStatus(
        wrongType,
        415,
        "POST teacher assignment with text/plain",
      );
      assert.equal(
        (JSON.parse(wrongTypeBody) as ErrorEnvelope).error.code,
        "UNSUPPORTED_MEDIA_TYPE",
      );

      smokeProblemTitle = `Smoke Problem ${smokeSuffix}`;
      const problemResponse = await teacherClient.request(
        "/api/v1/teacher/problems",
        {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({
            title: smokeProblemTitle,
            description: "Smoke test coding problem description.",
            difficulty: "EASY",
            labId: randomUUID(),
            visibility: "PUBLIC",
            timeLimitMs: 2000,
            memoryLimitKb: 131072,
            templates: [
              {
                language: "PYTHON",
                starterCode: "def solve(value):\n    # smoke\n    pass\n",
              },
            ],
            testCases: [
              {
                input: "visible-input\n",
                expectedOutput: "visible-output\n",
                explanation: "Visible smoke sample",
                isHidden: false,
              },
              {
                input: smokeHiddenInput,
                expectedOutput: smokeHiddenOutput,
                explanation: null,
                isHidden: true,
              },
            ],
          }),
        },
      );
      const problemBody = await expectStatus(
        problemResponse,
        201,
        "POST /api/v1/teacher/problems",
      );
      const problem = (
        JSON.parse(problemBody) as JsonEnvelope<{
          id: string;
          labId: string;
          visibility: string;
          status: string;
          slug: string;
        }>
      ).data;
      assert.equal(problem.labId, seedLabId);
      assert.equal(problem.visibility, "LAB");
      assert.equal(problem.status, "DRAFT");
      smokeProblemId = problem.id;
      smokeProblemSlug = problem.slug;
      smokeProblemIds.push(problem.id);

      smokeAssignmentTitle = `Smoke Assignment ${smokeSuffix}`;
      const assignmentResponse = await teacherClient.request(
        "/api/v1/teacher/assignments",
        {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({
            title: smokeAssignmentTitle,
            description: "Smoke test assignment description.",
            instructions: "Submit one solution per question.",
            startAt: "2026-12-01T00:00:00.000Z",
            dueAt: "2027-02-01T18:00:00.000Z",
            labId: randomUUID(),
          }),
        },
      );
      const assignmentBody = await expectStatus(
        assignmentResponse,
        201,
        "POST /api/v1/teacher/assignments",
      );
      const assignment = (
        JSON.parse(assignmentBody) as JsonEnvelope<{
          id: string;
          labId: string;
          status: string;
          title: string;
        }>
      ).data;
      assert.equal(assignment.labId, seedLabId);
      assert.equal(assignment.status, "DRAFT");
      smokeAssignmentId = assignment.id;
      smokeAssignmentIds.push(assignment.id);

      const addQuestionResponse = await teacherClient.request(
        `/api/v1/teacher/assignments/${assignment.id}/questions`,
        {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({ problemId: problem.id, points: 20 }),
        },
      );
      const withQuestion = (
        JSON.parse(
          await expectStatus(
            addQuestionResponse,
            201,
            "POST teacher assignment question",
          ),
        ) as JsonEnvelope<{
          questions: Array<{ id: string; points: number }>;
          totalPoints: number;
        }>
      ).data;
      assert.equal(withQuestion.questions.length, 1);
      assert.equal(withQuestion.totalPoints, 20);
      smokeAssignmentQuestionId = withQuestion.questions[0]?.id;
      assert.ok(
        smokeAssignmentQuestionId,
        "created assignment question id should be returned",
      );

      const publishResponse = await teacherClient.request(
        `/api/v1/teacher/assignments/${assignment.id}/publish`,
        {
          method: "POST",
          headers: { origin: baseUrl },
        },
      );
      const published = (
        JSON.parse(
          await expectStatus(
            publishResponse,
            200,
            "POST teacher assignment publish",
          ),
        ) as JsonEnvelope<{ status: string; isLocked: boolean }>
      ).data;
      assert.equal(published.status, "PUBLISHED");
      assert.equal(published.isLocked, true);

      const problemAfterPublish = (
        JSON.parse(
          await expectStatus(
            await teacherClient.request(
              `/api/v1/teacher/problems/${problem.id}`,
            ),
            200,
            "GET smoke problem after publish",
          ),
        ) as JsonEnvelope<{ status: string; isLocked: boolean }>
      ).data;
      assert.equal(problemAfterPublish.status, "PUBLISHED");
      assert.equal(problemAfterPublish.isLocked, true);

      const lockedUpdate = await teacherClient.request(
        `/api/v1/teacher/assignments/${assignment.id}`,
        {
          method: "PATCH",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({ title: "Smoke Locked Edit" }),
        },
      );
      const lockedUpdateBody = await expectStatus(
        lockedUpdate,
        409,
        "PATCH published assignment as teacher",
      );
      assert.equal(
        (JSON.parse(lockedUpdateBody) as ErrorEnvelope).error.code,
        "ASSIGNMENT_LOCKED",
      );

      const overrideAttempt = await teacherClient.request(
        `/api/v1/teacher/assignments/${assignment.id}`,
        {
          method: "PATCH",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({
            title: "Smoke Teacher Override Attempt",
            overrideReason: "Teacher cannot override locked content",
          }),
        },
      );
      const overrideAttemptBody = await expectStatus(
        overrideAttempt,
        403,
        "teacher override attempt",
      );
      assert.equal(
        (JSON.parse(overrideAttemptBody) as ErrorEnvelope).error.code,
        "OVERRIDE_FORBIDDEN",
      );

      const lockedProblemEdit = await teacherClient.request(
        `/api/v1/teacher/problems/${problem.id}`,
        {
          method: "PATCH",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({ title: "Smoke Locked Problem Edit" }),
        },
      );
      const lockedProblemBody = await expectStatus(
        lockedProblemEdit,
        409,
        "PATCH locked problem as teacher",
      );
      assert.equal(
        (JSON.parse(lockedProblemBody) as ErrorEnvelope).error.code,
        "PROBLEM_LOCKED",
      );

      const draftAssignmentResponse = await teacherClient.request(
        "/api/v1/teacher/assignments",
        {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({
            title: `Smoke Draft Assignment ${smokeSuffix}`,
            description: "Draft assignment must stay hidden from students.",
            startAt: "2026-12-01T00:00:00.000Z",
            dueAt: "2027-02-01T18:00:00.000Z",
          }),
        },
      );
      const draftAssignment = (
        JSON.parse(
          await expectStatus(
            draftAssignmentResponse,
            201,
            "POST teacher draft assignment",
          ),
        ) as JsonEnvelope<{ id: string }>
      ).data;
      smokeDraftAssignmentId = draftAssignment.id;
      smokeAssignmentIds.push(draftAssignment.id);
    });

    console.log("\nPhase 5 teacher grading and evaluation");
    await step("teacher reviews a live submission, recalculates grades, adjusts marks, finalizes, and exports", async () => {
      assert.ok(seedLabId, "seeded lab id should be loaded");
      assert.ok(smokeAssignmentId, "smoke assignment id must exist");
      assert.ok(smokeAssignmentQuestionId, "smoke question id must exist");
      assert.ok(smokeProblemId, "smoke problem id must exist");
      assert.ok(teacherUserId, "teacher user id should be loaded");

      const student = await prisma.student.findFirst({
        where: { user: { email: STUDENT_EMAIL } },
        select: {
          id: true,
          studentId: true,
          user: { select: { name: true } },
        },
      });
      assert.ok(student, "seeded student profile should exist");
      smokeStudentId = student.id;

      const testCases = await prisma.testCase.findMany({
        where: { problemId: smokeProblemId },
        select: { id: true, isHidden: true },
      });
      const visibleCase = testCases.find((entry) => !entry.isHidden);
      const hiddenCase = testCases.find((entry) => entry.isHidden);
      assert.ok(
        visibleCase && hiddenCase,
        "smoke problem should have visible and hidden test cases",
      );

      const submission = await prisma.submission.create({
        data: {
          studentId: student.id,
          problemId: smokeProblemId,
          assignmentQuestionId: smokeAssignmentQuestionId,
          labId: seedLabId,
          language: "PYTHON",
          sourceCode: "print('smoke accepted')",
          isRunOnly: false,
          status: "ACCEPTED",
          stdout: smokeGradedStdout,
          stderr: smokeGradedStderr,
          submittedAt: new Date("2026-12-01T10:00:00.000Z"),
          startedAt: new Date("2026-12-01T10:00:01.000Z"),
          completedAt: new Date("2026-12-01T10:00:02.000Z"),
          executionTimeMs: 21,
          memoryKb: 2048,
          passedTests: 2,
          totalTests: 2,
        },
      });
      await prisma.submissionResult.createMany({
        data: [
          {
            submissionId: submission.id,
            testCaseId: visibleCase.id,
            order: 1,
            verdict: "ACCEPTED",
            isHiddenSnapshot: false,
            executionTimeMs: 10,
            memoryKb: 1024,
            stdout: smokeVisibleResultStdout,
            stderr: null,
          },
          {
            submissionId: submission.id,
            testCaseId: hiddenCase.id,
            order: 2,
            verdict: "ACCEPTED",
            isHiddenSnapshot: true,
            executionTimeMs: 11,
            memoryKb: 1024,
            stdout: smokeHiddenResultSecret,
            stderr: "smoke-hidden-result-stderr",
          },
        ],
      });

      const recalcBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/grades/${student.id}/recalculate?assignmentId=${smokeAssignmentId}`,
          {
            method: "POST",
            headers: { origin: baseUrl, "content-type": "application/json" },
            body: JSON.stringify({}),
          },
        ),
        200,
        "POST teacher grade recalculate",
      );
      const recalculated = JSON.parse(recalcBody) as JsonEnvelope<{
        grade: { status: string; autoScore: number; finalScore: number };
      }>;
      assert.equal(recalculated.data.grade.status, "AUTO_GRADED");
      assert.equal(recalculated.data.grade.autoScore, 20);
      assert.equal(recalculated.data.grade.finalScore, 20);

      const submissionListBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/submissions?assignmentId=${smokeAssignmentId}&status=ACCEPTED&q=${encodeURIComponent("STU-2026-0001")}`,
        ),
        200,
        "GET teacher submissions filtered",
      );
      const submissionList = JSON.parse(submissionListBody) as JsonEnvelope<{
        lab: { id: string };
        items: Array<{
          id: string;
          student: { id: string; name: string };
          assignment: { id: string } | null;
        }>;
      }>;
      assert.equal(submissionList.data.lab.id, seedLabId);
      const listedSubmission = submissionList.data.items.find(
        (entry) => entry.id === submission.id,
      );
      assert.ok(listedSubmission, "accepted smoke submission should be listed");
      assert.equal(listedSubmission.student.id, student.id);
      assert.equal(listedSubmission.assignment?.id, smokeAssignmentId);

      const submissionDetailRaw = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/submissions/${submission.id}`,
        ),
        200,
        "GET teacher submission detail",
      );
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
        smokeGradedStdout,
        smokeGradedStderr,
        "isHiddenSnapshot",
      ]) {
        assert.ok(
          !submissionDetailRaw.includes(secret),
          `teacher submission detail must not expose ${JSON.stringify(secret)}`,
        );
      }
      assert.ok(
        submissionDetailRaw.includes(smokeVisibleResultStdout),
        "teacher submission detail should include visible result output",
      );
      const submissionDetail = JSON.parse(submissionDetailRaw) as JsonEnvelope<{
        submission: {
          id: string;
          status: string;
          results: Array<{
            isHidden: boolean;
            input?: string | null;
            stdout?: string | null;
          }>;
        };
        comparison: unknown;
      }>;
      assert.equal(submissionDetail.data.submission.id, submission.id);
      assert.equal(submissionDetail.data.submission.status, "ACCEPTED");
      assert.equal(submissionDetail.data.comparison, null);
      assert.equal(submissionDetail.data.submission.results.length, 2);
      const hiddenResult = submissionDetail.data.submission.results.find(
        (entry) => entry.isHidden,
      );
      assert.ok(hiddenResult, "hidden per-test result metadata should exist");
      assert.equal(hiddenResult.input ?? null, null);
      assert.equal(hiddenResult.stdout ?? null, null);
      const visibleResult = submissionDetail.data.submission.results.find(
        (entry) => !entry.isHidden,
      );
      assert.equal(visibleResult?.stdout, smokeVisibleResultStdout);

      await expectStatus(
        await teacherClient.request("/api/v1/teacher/submissions/filter-options"),
        200,
        "GET teacher submission filter options",
      );

      const gradebookBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/grades?assignmentId=${smokeAssignmentId}`,
        ),
        200,
        "GET teacher gradebook",
      );
      const gradebook = JSON.parse(gradebookBody) as JsonEnvelope<{
        lab: { id: string };
        assignment: { id: string; totalPoints: number };
        items: Array<{
          studentId: string;
          status: string;
          finalScore: number | null;
        }>;
      }>;
      assert.equal(gradebook.data.lab.id, seedLabId);
      assert.equal(gradebook.data.assignment.totalPoints, 20);
      const gradebookRow = gradebook.data.items.find(
        (entry) => entry.studentId === student.id,
      );
      assert.ok(gradebookRow, "student should appear in the smoke gradebook");
      assert.equal(gradebookRow.status, "AUTO_GRADED");
      assert.equal(gradebookRow.finalScore, 20);

      const analyticsBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/analytics?assignmentId=${smokeAssignmentId}`,
        ),
        200,
        "GET teacher analytics",
      );
      const analytics = JSON.parse(analyticsBody) as JsonEnvelope<{
        lab: { id: string };
        assignments: Array<{
          id: string;
          submissionCount: number;
          acceptedSubmissionCount: number;
          gradedStudents: number;
        }>;
      }>;
      assert.equal(analytics.data.lab.id, seedLabId);
      const analyticsAssignment = analytics.data.assignments.find(
        (entry) => entry.id === smokeAssignmentId,
      );
      assert.ok(analyticsAssignment, "smoke assignment analytics should exist");
      assert.equal(analyticsAssignment.submissionCount, 1);
      assert.equal(analyticsAssignment.acceptedSubmissionCount, 1);
      assert.ok(analyticsAssignment.gradedStudents >= 1);

      const missingCsrfBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/grades/${student.id}/adjust?assignmentId=${smokeAssignmentId}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              scope: "ASSIGNMENT",
              newScore: 18,
              reason: smokeAdjustReason,
            }),
          },
        ),
        403,
        "teacher adjust without origin",
      );
      assert.equal(
        (JSON.parse(missingCsrfBody) as ErrorEnvelope).error.code,
        "CSRF_ORIGIN_MISSING",
      );

      const adjustBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/grades/${student.id}/adjust?assignmentId=${smokeAssignmentId}`,
          {
            method: "POST",
            headers: { origin: baseUrl, "content-type": "application/json" },
            body: JSON.stringify({
              scope: "ASSIGNMENT",
              newScore: 18,
              reason: smokeAdjustReason,
            }),
          },
        ),
        200,
        "POST teacher adjust marks",
      );
      const adjusted = JSON.parse(adjustBody) as JsonEnvelope<{
        gradeId: string;
        grade: { status: string; finalScore: number };
      }>;
      assert.equal(adjusted.data.grade.status, "NEEDS_REVIEW");
      assert.equal(adjusted.data.grade.finalScore, 18);
      assert.equal(
        await prisma.auditLog.count({
          where: {
            action: "GRADE_MARKS_ADJUSTED",
            entityId: adjusted.data.gradeId,
          },
        }),
        1,
        "manual marks adjustment should be audited",
      );

      await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/grades/${student.id}/feedback?assignmentId=${smokeAssignmentId}`,
          {
            method: "POST",
            headers: { origin: baseUrl, "content-type": "application/json" },
            body: JSON.stringify({
              feedback: "Smoke draft feedback before finalization.",
            }),
          },
        ),
        200,
        "POST teacher grade feedback",
      );

      const finalizeBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/grades/${student.id}/finalize?assignmentId=${smokeAssignmentId}`,
          {
            method: "POST",
            headers: { origin: baseUrl, "content-type": "application/json" },
            body: JSON.stringify({ feedback: smokeFinalizeFeedback }),
          },
        ),
        200,
        "POST teacher finalize grade",
      );
      const finalized = JSON.parse(finalizeBody) as JsonEnvelope<{
        gradeId: string;
        grade: { status: string; finalScore: number };
      }>;
      assert.equal(finalized.data.grade.status, "REVIEWED");
      assert.equal(finalized.data.grade.finalScore, 18);
      const finalizedAudit = await prisma.auditLog.findFirst({
        where: {
          action: "GRADE_FINALIZED",
          entityId: finalized.data.gradeId,
        },
      });
      assert.ok(finalizedAudit, "grade finalization should be audited");

      const lockedAdjustBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/grades/${student.id}/adjust?assignmentId=${smokeAssignmentId}`,
          {
            method: "POST",
            headers: { origin: baseUrl, "content-type": "application/json" },
            body: JSON.stringify({
              scope: "ASSIGNMENT",
              newScore: 17,
              reason: "Late change after finalization",
            }),
          },
        ),
        409,
        "teacher adjust after finalization",
      );
      assert.equal(
        (JSON.parse(lockedAdjustBody) as ErrorEnvelope).error.code,
        "GRADE_FINALIZED",
      );

      const pageChecks: Array<[string, string[]]> = [
        [
          `/teacher/submissions?assignmentId=${smokeAssignmentId}`,
          ["Submissions", smokeAssignmentTitle, smokeProblemTitle],
        ],
        [
          `/teacher/submissions/${submission.id}`,
          [
            "Submission overview",
            "Source code",
            "Test results",
            smokeProblemTitle,
          ],
        ],
        [
          `/teacher/grades?assignmentId=${smokeAssignmentId}`,
          ["Gradebook", smokeAssignmentTitle, student.user.name],
        ],
        [
          `/teacher/grades/${student.id}?assignmentId=${smokeAssignmentId}`,
          ["Grade summary", smokeAssignmentTitle, student.user.name],
        ],
        [
          `/teacher/analytics?assignmentId=${smokeAssignmentId}`,
          ["Analytics", smokeAssignmentTitle, "Completion rate"],
        ],
      ];
      for (const [path, markers] of pageChecks) {
        const response = await teacherClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
        for (const secret of [
          smokeHiddenInput.trim(),
          smokeHiddenOutput.trim(),
          smokeHiddenResultSecret,
          smokeGradedStdout,
          smokeGradedStderr,
        ]) {
          assert.ok(
            !body.includes(secret),
            `${path} must not expose ${JSON.stringify(secret)}`,
          );
        }
      }

      const resultsCsvResponse = await teacherClient.request(
        `/api/v1/teacher/exports?type=assignment-results&format=csv&assignmentId=${smokeAssignmentId}`,
      );
      assert.equal(resultsCsvResponse.status, 200, "assignment results CSV");
      assert.match(
        resultsCsvResponse.headers.get("content-type") ?? "",
        /text\/csv/i,
      );
      assert.match(
        resultsCsvResponse.headers.get("content-disposition") ?? "",
        /^attachment; filename=".+\.csv"$/,
      );
      const resultsCsvBytes = new Uint8Array(
        await resultsCsvResponse.arrayBuffer(),
      );
      assert.ok(
        resultsCsvBytes[0] === 0xef &&
          resultsCsvBytes[1] === 0xbb &&
          resultsCsvBytes[2] === 0xbf,
        "assignment results CSV should include a UTF-8 BOM",
      );
      const resultsCsv = new TextDecoder("utf-8", {
        ignoreBOM: true,
      }).decode(resultsCsvBytes);
      assert.ok(resultsCsv.includes("Student ID,Roll Number,Student Name"));
      assert.ok(resultsCsv.includes(student.studentId));
      assert.ok(resultsCsv.includes(student.user.name));
      assert.ok(resultsCsv.includes("REVIEWED"));
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
      ]) {
        assert.ok(
          !resultsCsv.includes(secret),
          "assignment results export must not expose hidden tests",
        );
      }
      assert.ok(
        (await prisma.auditLog.count({
          where: {
            action: "ASSIGNMENT_RESULTS_EXPORTED",
            entityId: smokeAssignmentId,
          },
        })) >= 1,
        "assignment results export should be audited",
      );

      const resultsPdfResponse = await teacherClient.request(
        `/api/v1/teacher/exports?type=assignment-results&format=pdf&assignmentId=${smokeAssignmentId}`,
      );
      assert.equal(resultsPdfResponse.status, 200, "assignment results PDF");
      assert.match(
        resultsPdfResponse.headers.get("content-type") ?? "",
        /application\/pdf/i,
      );
      assert.match(
        resultsPdfResponse.headers.get("content-disposition") ?? "",
        /^attachment; filename=".+\.pdf"$/,
      );
      const resultsPdfText = new TextDecoder("latin1").decode(
        new Uint8Array(await resultsPdfResponse.arrayBuffer()),
      );
      assert.ok(resultsPdfText.startsWith("%PDF-1.4"));
      assert.ok(resultsPdfText.includes("Assignment Results"));
      assert.ok(resultsPdfText.includes(smokeAssignmentTitle));
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
      ]) {
        assert.ok(
          !resultsPdfText.includes(secret),
          "assignment results PDF must not expose hidden tests",
        );
      }

      const labCsvResponse = await teacherClient.request(
        "/api/v1/teacher/exports?type=lab-performance&format=csv",
      );
      assert.equal(labCsvResponse.status, 200, "lab performance CSV");
      assert.match(
        labCsvResponse.headers.get("content-type") ?? "",
        /text\/csv/i,
      );
      const labCsv = new TextDecoder("utf-8", { ignoreBOM: true }).decode(
        new Uint8Array(await labCsvResponse.arrayBuffer()),
      );
      assert.ok(labCsv.includes("Completion Rate %"));
      assert.ok(labCsv.includes(smokeAssignmentTitle));
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
      ]) {
        assert.ok(
          !labCsv.includes(secret),
          "lab performance export must not expose hidden tests",
        );
      }
      const labExportAudit = await prisma.auditLog.findFirst({
        where: {
          action: "LAB_PERFORMANCE_EXPORTED",
          entityId: seedLabId,
          actorId: teacherUserId,
        },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
      assert.ok(labExportAudit, "lab performance export should be audited");
      smokeAuditLogIds.push(labExportAudit.id);
    });

    console.log("\nPhase 6 teacher leaderboards, reports, notifications, and search");
    await step("Phase 6 teacher leaderboards, reports, search, and notifications enforce lab scope", async () => {
      assert.ok(teacherUserId, "teacher user id should be loaded");
      assert.ok(seedLabId, "seeded lab id should be loaded");
      assert.ok(smokeAssignmentId, "smoke assignment id must exist");
      assert.ok(smokeStudentId, "smoke student id should exist");
      const draftLab = await prisma.lab.findUnique({
        where: { code: "LAB-NET-1" },
        select: { id: true },
      });
      assert.ok(draftLab, "seeded draft lab should exist");
      const studentUser = await prisma.student.findUniqueOrThrow({
        where: { id: smokeStudentId },
        select: { userId: true },
      });
      const baselineTeacherAuditIds = (
        await prisma.auditLog.findMany({
          where: {
            action: {
              in: [
                "TEACHER_REPORT_EXPORTED",
                "LAB_PERFORMANCE_EXPORTED",
                "ASSIGNMENT_RESULTS_EXPORTED",
              ],
            },
          },
          select: { id: true },
        })
      ).map((entry) => entry.id);
      const otherLabAssignment = await prisma.assignment.create({
        data: {
          labId: draftLab.id,
          createdById: teacherUserId,
          title: `Smoke Other Lab Assignment ${smokeSuffix}`,
          description: "Cross-lab report isolation fixture.",
          startAt: new Date("2026-12-01T00:00:00.000Z"),
          dueAt: new Date("2027-02-01T18:00:00.000Z"),
          status: "DRAFT",
        },
      });
      smokeAssignmentIds.push(otherLabAssignment.id);

      const pageChecks: Array<[string, string[]]> = [
        [
          "/teacher/leaderboard",
          ["Leaderboard", "Leaderboard CSV", "Leaderboard PDF", "LAB-PROG-1"],
        ],
        [
          "/teacher/analytics",
          [
            "Analytics",
            "30-day submission trends",
            "Weekly and monthly activity",
            "Lab leaderboard snapshots",
            "Leaderboard CSV",
          ],
        ],
        ["/notifications", ["Notifications", "Unread", "All"]],
        ["/search?q=Aarav", ["Search", "Found", "Aarav Mehta"]],
      ];
      for (const [path, markers] of pageChecks) {
        const response = await teacherClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
        for (const secret of [
          smokeHiddenInput.trim(),
          smokeHiddenOutput.trim(),
          smokeHiddenResultSecret,
        ]) {
          assert.ok(
            !body.includes(secret),
            `${path} must not expose ${JSON.stringify(secret)}`,
          );
        }
      }

      const labBoardBody = await expectStatus(
        await teacherClient.request("/api/v1/teacher/leaderboard"),
        200,
        "GET teacher lab leaderboard",
      );
      const labBoard = JSON.parse(labBoardBody) as JsonEnvelope<{
        lab: { id: string; code: string; name: string };
        scope: string;
        periodKey: string;
        entries: Array<{ student: { id: string; studentId: string } }>;
      }>;
      assert.equal(labBoard.data.lab.id, seedLabId);
      assert.equal(labBoard.data.lab.code, "LAB-PROG-1");
      assert.equal(labBoard.data.scope, "LAB");
      assert.equal(labBoard.data.periodKey, "ALL");
      assert.ok(
        labBoard.data.entries.some(
          (entry) =>
            entry.student.id === smokeStudentId &&
            entry.student.studentId === "STU-2026-0001",
        ),
        "teacher lab leaderboard should include the enrolled seeded student",
      );
      assert.ok(!labBoardBody.includes(smokeHiddenInput.trim()));
      assert.ok(!labBoardBody.includes(smokeHiddenOutput.trim()));

      const collegeBoardBody = await expectStatus(
        await teacherClient.request(
          "/api/v1/teacher/leaderboard?scope=COLLEGE&period=ALL_TIME",
        ),
        200,
        "GET teacher college leaderboard",
      );
      const collegeBoard = JSON.parse(collegeBoardBody) as JsonEnvelope<{
        lab: { id: string };
        scope: string;
        periodKey: string;
        entries: Array<{ student: { id: string } }>;
      }>;
      assert.equal(collegeBoard.data.scope, "COLLEGE");
      assert.equal(collegeBoard.data.lab.id, seedLabId);
      assert.equal(collegeBoard.data.periodKey, "ALL");
      assert.ok(
        collegeBoard.data.entries.some(
          (entry) => entry.student.id === smokeStudentId,
        ),
      );

      const crossLabBoardBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/leaderboard?scope=LAB&scopeId=${draftLab.id}`,
        ),
        404,
        "GET teacher cross-lab leaderboard",
      );
      assert.equal(
        (JSON.parse(crossLabBoardBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );

      const leaderboardCsvResponse = await teacherClient.request(
        "/api/v1/teacher/reports?type=leaderboard&format=csv&period=ALL_TIME",
      );
      const leaderboardCsvBytes = new Uint8Array(
        await leaderboardCsvResponse.arrayBuffer(),
      );
      assert.equal(
        leaderboardCsvResponse.status,
        200,
        "teacher leaderboard CSV report",
      );
      assert.equal(
        leaderboardCsvResponse.headers.get("content-type"),
        "text/csv; charset=utf-8",
      );
      assert.match(
        leaderboardCsvResponse.headers.get("content-disposition") ?? "",
        /^attachment; filename="leaderboard-lab-lab-prog-1-all_time-\d{4}-\d{2}-\d{2}\.csv"$/,
      );
      assert.equal(
        leaderboardCsvResponse.headers.get("x-content-type-options"),
        "nosniff",
      );
      assert.equal(
        leaderboardCsvResponse.headers.get("cache-control"),
        "private, no-store, max-age=0",
      );
      assert.ok(
        leaderboardCsvBytes[0] === 0xef &&
          leaderboardCsvBytes[1] === 0xbb &&
          leaderboardCsvBytes[2] === 0xbf,
        "teacher leaderboard CSV should include a UTF-8 BOM",
      );
      const leaderboardCsv = new TextDecoder("utf-8", {
        ignoreBOM: true,
      }).decode(leaderboardCsvBytes);
      assert.ok(
        leaderboardCsv.includes(
          "Rank,Student ID,Roll Number,Student Name,Department Code,Points",
        ),
      );
      assert.ok(leaderboardCsv.includes("STU-2026-0001"));
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
      ]) {
        assert.ok(
          !leaderboardCsv.includes(secret),
          "teacher leaderboard CSV must not expose hidden tests",
        );
      }

      const leaderboardPdfResponse = await teacherClient.request(
        "/api/v1/teacher/reports?type=leaderboard&format=pdf&period=ALL_TIME",
      );
      const leaderboardPdfBytes = new Uint8Array(
        await leaderboardPdfResponse.arrayBuffer(),
      );
      assert.equal(
        leaderboardPdfResponse.status,
        200,
        "teacher leaderboard PDF report",
      );
      assert.equal(
        leaderboardPdfResponse.headers.get("content-type"),
        "application/pdf",
      );
      assert.match(
        leaderboardPdfResponse.headers.get("content-disposition") ?? "",
        /^attachment; filename="leaderboard-lab-lab-prog-1-all_time-\d{4}-\d{2}-\d{2}\.pdf"$/,
      );
      assert.equal(
        leaderboardPdfResponse.headers.get("x-content-type-options"),
        "nosniff",
      );
      const leaderboardPdfText =
        new TextDecoder("latin1").decode(leaderboardPdfBytes);
      assert.ok(leaderboardPdfText.startsWith("%PDF-1.4"));
      assert.ok(leaderboardPdfText.includes("Lab Leaderboard"));
      assert.ok(leaderboardPdfText.includes("LAB-PROG-1"));
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
      ]) {
        assert.ok(
          !leaderboardPdfText.includes(secret),
          "teacher leaderboard PDF must not expose hidden tests",
        );
      }

      const labPerformancePdfResponse = await teacherClient.request(
        "/api/v1/teacher/reports?type=lab-performance&format=pdf",
      );
      const labPerformancePdfBytes = new Uint8Array(
        await labPerformancePdfResponse.arrayBuffer(),
      );
      assert.equal(
        labPerformancePdfResponse.status,
        200,
        "teacher lab performance PDF report",
      );
      assert.equal(
        labPerformancePdfResponse.headers.get("content-type"),
        "application/pdf",
      );
      assert.match(
        labPerformancePdfResponse.headers.get("content-disposition") ?? "",
        /^attachment; filename="lab-performance-lab-prog-1-\d{4}-\d{2}-\d{2}\.pdf"$/,
      );
      const labPerformancePdfText = new TextDecoder("latin1").decode(
        labPerformancePdfBytes,
      );
      assert.ok(labPerformancePdfText.startsWith("%PDF-1.4"));
      assert.ok(labPerformancePdfText.includes("Lab Performance"));
      assert.ok(labPerformancePdfText.includes("LAB-PROG-1"));
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
      ]) {
        assert.ok(
          !labPerformancePdfText.includes(secret),
          "teacher lab performance PDF must not expose hidden tests",
        );
      }

      const resultsCsvResponse = await teacherClient.request(
        `/api/v1/teacher/reports?type=assignment-results&format=csv&assignmentId=${smokeAssignmentId}`,
      );
      const resultsCsvBytes = new Uint8Array(
        await resultsCsvResponse.arrayBuffer(),
      );
      assert.equal(
        resultsCsvResponse.status,
        200,
        "teacher assignment results CSV report",
      );
      assert.equal(
        resultsCsvResponse.headers.get("content-type"),
        "text/csv; charset=utf-8",
      );
      assert.match(
        resultsCsvResponse.headers.get("content-disposition") ?? "",
        /^attachment; filename="assignment-results-.+\.csv"$/,
      );
      assert.ok(
        resultsCsvBytes[0] === 0xef &&
          resultsCsvBytes[1] === 0xbb &&
          resultsCsvBytes[2] === 0xbf,
        "teacher assignment results CSV should include a UTF-8 BOM",
      );
      const resultsCsv = new TextDecoder("utf-8", {
        ignoreBOM: true,
      }).decode(resultsCsvBytes);
      assert.ok(resultsCsv.includes("Student ID,Roll Number,Student Name"));
      assert.ok(resultsCsv.includes("STU-2026-0001"));
      assert.ok(resultsCsv.includes("REVIEWED"));
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
      ]) {
        assert.ok(
          !resultsCsv.includes(secret),
          "teacher assignment results report must not expose hidden tests",
        );
      }

      const crossLabResultsBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/reports?type=assignment-results&format=csv&assignmentId=${otherLabAssignment.id}`,
        ),
        404,
        "GET teacher cross-lab assignment report",
      );
      assert.equal(
        (JSON.parse(crossLabResultsBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );
      const unknownAssignmentBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/teacher/reports?type=assignment-results&format=csv&assignmentId=${randomUUID()}`,
        ),
        404,
        "GET teacher unknown assignment report",
      );
      assert.equal(
        (JSON.parse(unknownAssignmentBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );
      const missingAssignmentBody = await expectStatus(
        await teacherClient.request(
          "/api/v1/teacher/reports?type=assignment-results&format=csv",
        ),
        422,
        "GET teacher assignment report without assignmentId",
      );
      assert.equal(
        (JSON.parse(missingAssignmentBody) as ErrorEnvelope).error.code,
        "VALIDATION_ERROR",
      );

      const newTeacherAudits = await prisma.auditLog.findMany({
        where: {
          action: {
            in: [
              "TEACHER_REPORT_EXPORTED",
              "LAB_PERFORMANCE_EXPORTED",
              "ASSIGNMENT_RESULTS_EXPORTED",
            ],
          },
          ...(baselineTeacherAuditIds.length > 0
            ? { id: { notIn: baselineTeacherAuditIds } }
            : {}),
        },
        orderBy: { createdAt: "asc" },
      });
      const leaderboardReportAudits = newTeacherAudits.filter(
        (entry) => entry.action === "TEACHER_REPORT_EXPORTED",
      );
      assert.equal(leaderboardReportAudits.length, 2);
      assert.deepEqual(
        leaderboardReportAudits
          .map((entry) => {
            const metadata = entry.metadata as {
              type?: string;
              format?: string;
              period?: string;
              rowCount?: number;
            };
            assert.equal(entry.actorId, teacherUserId);
            assert.equal(entry.entityType, "Report");
            assert.equal(entry.entityId, seedLabId);
            assert.equal(metadata.type, "leaderboard");
            assert.equal(metadata.period, "ALL_TIME");
            assert.equal(typeof metadata.rowCount, "number");
            return metadata.format;
          })
          .sort(),
        ["csv", "pdf"],
      );
      const labPerformanceAudits = newTeacherAudits.filter(
        (entry) => entry.action === "LAB_PERFORMANCE_EXPORTED",
      );
      assert.equal(labPerformanceAudits.length, 1);
      assert.equal(labPerformanceAudits[0]?.actorId, teacherUserId);
      assert.equal(labPerformanceAudits[0]?.entityId, seedLabId);
      assert.equal(
        (labPerformanceAudits[0]?.metadata as { format?: string }).format,
        "pdf",
      );
      const assignmentReportAudits = newTeacherAudits.filter(
        (entry) => entry.action === "ASSIGNMENT_RESULTS_EXPORTED",
      );
      assert.equal(assignmentReportAudits.length, 1);
      assert.equal(assignmentReportAudits[0]?.actorId, teacherUserId);
      assert.equal(assignmentReportAudits[0]?.entityId, smokeAssignmentId);
      assert.equal(
        (assignmentReportAudits[0]?.metadata as { format?: string }).format,
        "csv",
      );
      for (const entry of newTeacherAudits) {
        smokeAuditLogIds.push(entry.id);
      }

      const teacherSearchBody = await expectStatus(
        await teacherClient.request("/api/v1/search?q=Aarav&limit=10"),
        200,
        "GET teacher search",
      );
      const teacherSearch = JSON.parse(teacherSearchBody) as JsonEnvelope<{
        role: string;
        total: number;
        groups: Array<{
          key: string;
          items: Array<{ id: string; href: string }>;
        }>;
      }>;
      assert.equal(teacherSearch.data.role, "TEACHER");
      assert.ok(teacherSearch.data.total >= 1);
      assert.ok(
        teacherSearch.data.groups.every((group) =>
          ["students", "assignments", "problems", "announcements"].includes(
            group.key,
          ),
        ),
      );
      const teacherStudentGroup = teacherSearch.data.groups.find(
        (group) => group.key === "students",
      );
      assert.ok(
        teacherStudentGroup?.items.some(
          (item) =>
            item.id === smokeStudentId &&
            item.href === `/teacher/students/${smokeStudentId}`,
        ),
        "teacher search should return lab students with teacher hrefs",
      );
      const teacherSearchSerialized = JSON.stringify(teacherSearch.data);
      assert.ok(!teacherSearchSerialized.includes(smokeHiddenInput.trim()));
      assert.ok(!teacherSearchSerialized.includes(smokeHiddenOutput.trim()));
      const hiddenTeacherSearchBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/search?q=${encodeURIComponent(smokeHiddenInput.trim())}`,
        ),
        200,
        "GET teacher search for hidden test token",
      );
      const hiddenTeacherSearch = JSON.parse(
        hiddenTeacherSearchBody,
      ) as JsonEnvelope<{ total: number; groups: unknown[] }>;
      assert.equal(hiddenTeacherSearch.data.total, 0);
      assert.deepEqual(hiddenTeacherSearch.data.groups, []);

      const teacherUnreadBeforeRaw = await expectStatus(
        await teacherClient.request("/api/v1/notifications/unread-count"),
        200,
        "GET teacher unread count before notice",
      );
      const teacherUnreadBefore = (
        JSON.parse(teacherUnreadBeforeRaw) as JsonEnvelope<{
          unreadCount: number;
        }>
      ).data.unreadCount;
      const teacherNotice = await prisma.notification.create({
        data: {
          userId: teacherUserId,
          type: "SYSTEM",
          title: `Smoke Phase 6 teacher notice ${smokeSuffix}`,
          body: "Teacher notification smoke body",
          link: "/notifications",
          dedupeKey: `${smokeNotificationPrefix}-teacher-a`,
        },
      });
      const studentNotice = await prisma.notification.create({
        data: {
          userId: studentUser.userId,
          type: "SYSTEM",
          title: `Smoke Phase 6 student notice ${smokeSuffix}`,
          body: "Student notification smoke body",
          link: "/notifications",
          dedupeKey: `${smokeNotificationPrefix}-student-a`,
        },
      });

      const teacherUnreadAfterCreateRaw = await expectStatus(
        await teacherClient.request("/api/v1/notifications/unread-count"),
        200,
        "GET teacher unread count after notice",
      );
      const teacherUnreadAfterCreate = (
        JSON.parse(teacherUnreadAfterCreateRaw) as JsonEnvelope<{
          unreadCount: number;
        }>
      ).data.unreadCount;
      assert.equal(teacherUnreadAfterCreate, teacherUnreadBefore + 1);

      const teacherUnreadListRaw = await expectStatus(
        await teacherClient.request(
          "/api/v1/notifications?unreadOnly=true&pageSize=100",
        ),
        200,
        "GET teacher unread notifications",
      );
      const teacherUnreadList = JSON.parse(teacherUnreadListRaw) as JsonEnvelope<{
        items: Array<{
          id: string;
          title: string;
          read: boolean;
          link: string | null;
        }>;
        unreadCount: number;
      }>;
      assert.equal(teacherUnreadList.data.unreadCount, teacherUnreadAfterCreate);
      assert.ok(
        teacherUnreadList.data.items.some(
          (item) =>
            item.id === teacherNotice.id &&
            item.title === teacherNotice.title &&
            item.read === false &&
            item.link === "/notifications",
        ),
        "teacher notification list should include the unread notice",
      );

      const foreignNoticeBody = await expectStatus(
        await teacherClient.request(
          `/api/v1/notifications/${studentNotice.id}/read`,
          { method: "POST", headers: { origin: baseUrl } },
        ),
        404,
        "POST teacher read of another user's notification",
      );
      assert.equal(
        (JSON.parse(foreignNoticeBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );

      const markTeacherNoticeRaw = await expectStatus(
        await teacherClient.request(
          `/api/v1/notifications/${teacherNotice.id}/read`,
          { method: "POST", headers: { origin: baseUrl } },
        ),
        200,
        "POST teacher mark own notification read",
      );
      const markTeacherNotice = JSON.parse(
        markTeacherNoticeRaw,
      ) as JsonEnvelope<{
        id: string;
        read: boolean;
        readAt: string | null;
      }>;
      assert.equal(markTeacherNotice.data.id, teacherNotice.id);
      assert.equal(markTeacherNotice.data.read, true);
      assert.ok(markTeacherNotice.data.readAt);

      const teacherUnreadAfterReadRaw = await expectStatus(
        await teacherClient.request("/api/v1/notifications/unread-count"),
        200,
        "GET teacher unread count after read",
      );
      const teacherUnreadAfterRead = (
        JSON.parse(teacherUnreadAfterReadRaw) as JsonEnvelope<{
          unreadCount: number;
        }>
      ).data.unreadCount;
      assert.equal(teacherUnreadAfterRead, teacherUnreadBefore);

      for (const path of [
        "/api/v1/admin/leaderboards",
        "/api/v1/admin/reports?type=analytics-summary&format=csv",
        "/api/v1/student/leaderboard",
      ]) {
        const response = await teacherClient.request(path);
        const body = await expectStatus(response, 403, `GET ${path} as teacher`);
        assert.equal((JSON.parse(body) as ErrorEnvelope).error.code, "FORBIDDEN");
      }
      const teacherRebuildBody = await expectStatus(
        await teacherClient.request("/api/v1/admin/leaderboards/rebuild", {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
        403,
        "POST admin leaderboard rebuild as teacher",
      );
      assert.equal(
        (JSON.parse(teacherRebuildBody) as ErrorEnvelope).error.code,
        "FORBIDDEN",
      );
    });

    await step("teacher logout clears the session", async () => {
      const logoutResponse = await teacherClient.logout();
      await expectStatus(logoutResponse, 200, "POST /api/auth/signout");

      const me = await teacherClient.request("/api/v1/me");
      const meBody = await expectStatus(me, 401, "GET /api/v1/me after logout");
      assert.equal((JSON.parse(meBody) as ErrorEnvelope).error.code, "UNAUTHORIZED");

      await expectRedirect(
        await teacherClient.request("/teacher/dashboard"),
        "/login",
        "GET /teacher/dashboard after logout",
      );
    });

    console.log("\nPhase 3 super admin overrides");
    await step("super admin locked edits require recorded override reasons and are audited", async () => {
      assert.ok(smokeAssignmentId, "smoke assignment id must exist");
      assert.ok(smokeProblemId, "smoke problem id must exist");

      const missingAssignmentReason = await adminClient.request(
        `/api/v1/admin/assignments/${smokeAssignmentId}`,
        {
          method: "PATCH",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({ title: "Smoke Override Without Reason" }),
        },
      );
      const missingAssignmentBody = await expectStatus(
        missingAssignmentReason,
        422,
        "admin locked assignment edit without reason",
      );
      assert.equal(
        (JSON.parse(missingAssignmentBody) as ErrorEnvelope).error.code,
        "OVERRIDE_REASON_REQUIRED",
      );

      const overriddenTitle = `${smokeAssignmentTitle} (Admin Override)`;
      const overrideResponse = await adminClient.request(
        `/api/v1/admin/assignments/${smokeAssignmentId}`,
        {
          method: "PATCH",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({
            title: overriddenTitle,
            overrideReason: "Smoke test super admin correction",
          }),
        },
      );
      const overridden = (
        JSON.parse(
          await expectStatus(
            overrideResponse,
            200,
            "admin locked assignment override",
          ),
        ) as JsonEnvelope<{ title: string; status: string }>
      ).data;
      assert.equal(overridden.title, overriddenTitle);
      assert.equal(overridden.status, "PUBLISHED");
      smokeAssignmentTitle = overriddenTitle;

      const assignmentAudit = (
        JSON.parse(
          await expectStatus(
            await adminClient.request(
              `/api/v1/admin/audit-logs?q=${encodeURIComponent(smokeAssignmentId)}&pageSize=20`,
            ),
            200,
            "GET audit logs for smoke assignment",
          ),
        ) as JsonEnvelope<
          Array<{ action: string; entityId: string | null }>
        >
      ).data;
      assert.ok(
        assignmentAudit.some(
          (entry) =>
            entry.entityId === smokeAssignmentId &&
            entry.action === "ASSIGNMENT_OVERRIDE_UPDATED",
        ),
        "assignment override should be audited",
      );

      const missingProblemReason = await adminClient.request(
        `/api/v1/admin/problems/${smokeProblemId}`,
        {
          method: "PATCH",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({ title: "Smoke Problem Override Without Reason" }),
        },
      );
      const missingProblemBody = await expectStatus(
        missingProblemReason,
        422,
        "admin locked problem edit without reason",
      );
      assert.equal(
        (JSON.parse(missingProblemBody) as ErrorEnvelope).error.code,
        "OVERRIDE_REASON_REQUIRED",
      );

      const overriddenProblemTitle = `${smokeProblemTitle} (Admin Override)`;
      const problemOverrideResponse = await adminClient.request(
        `/api/v1/admin/problems/${smokeProblemId}`,
        {
          method: "PATCH",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({
            title: overriddenProblemTitle,
            overrideReason: "Smoke test problem wording correction",
          }),
        },
      );
      const overriddenProblem = (
        JSON.parse(
          await expectStatus(
            problemOverrideResponse,
            200,
            "admin locked problem override",
          ),
        ) as JsonEnvelope<{ title: string }>
      ).data;
      assert.equal(overriddenProblem.title, overriddenProblemTitle);

      const problemAudit = (
        JSON.parse(
          await expectStatus(
            await adminClient.request(
              `/api/v1/admin/audit-logs?q=${encodeURIComponent(smokeProblemId)}&pageSize=20`,
            ),
            200,
            "GET audit logs for smoke problem",
          ),
        ) as JsonEnvelope<
          Array<{ action: string; entityId: string | null }>
        >
      ).data;
      assert.ok(
        problemAudit.some(
          (entry) =>
            entry.entityId === smokeProblemId &&
            entry.action === "PROBLEM_OVERRIDE_UPDATED",
        ),
        "problem override should be audited",
      );
    });

    console.log("\nPhase 5 super admin grade oversight and overrides");
    await step("super admin inspects grades, overrides finalized marks with an audit trail, and loads grade pages", async () => {
      assert.ok(adminId, "admin id should be loaded");
      assert.ok(seedLabId, "seeded lab id should be loaded");
      assert.ok(smokeAssignmentId, "smoke assignment id must exist");
      assert.ok(smokeStudentId, "smoke student id must exist");

      const adminListRaw = await expectStatus(
        await adminClient.request(
          `/api/v1/admin/grades?assignmentId=${smokeAssignmentId}&q=STU-2026-0001`,
        ),
        200,
        "GET admin grades",
      );
      const adminList = JSON.parse(adminListRaw) as JsonEnvelope<
        Array<{
          id: string;
          status: string;
          autoScore: number;
          finalScore: number;
          student: {
            id: string;
            studentId: string;
            user: { name: string };
          };
          assignment: { id: string; title: string; lab: { id: string } };
        }>
      >;
      const listedGrade = adminList.data.find(
        (entry) =>
          entry.student.id === smokeStudentId &&
          entry.assignment.id === smokeAssignmentId,
      );
      assert.ok(listedGrade, "smoke grade should be listed for super admin");
      assert.equal(listedGrade.status, "REVIEWED");
      assert.equal(listedGrade.autoScore, 20);
      assert.equal(listedGrade.finalScore, 18);
      assert.equal(listedGrade.assignment.lab.id, seedLabId);

      const adminDetailRaw = await expectStatus(
        await adminClient.request(
          `/api/v1/admin/grades/${smokeStudentId}?assignmentId=${smokeAssignmentId}`,
        ),
        200,
        "GET admin grade detail",
      );
      const adminDetail = JSON.parse(adminDetailRaw) as JsonEnvelope<{
        assignment: { id: string; labId: string; lab: { id: string } };
        student: { id: string };
        grade: {
          id: string;
          status: string;
          autoScore: number;
          finalScore: number;
          feedback: string | null;
          adjustments: Array<{
            reason: string;
            previousScore: number;
            newScore: number;
          }>;
        };
        questions: Array<{
          assignmentQuestionId: string;
          autoScore: number;
          finalScore: number;
        }>;
      }>;
      assert.equal(adminDetail.data.assignment.id, smokeAssignmentId);
      assert.equal(adminDetail.data.assignment.lab.id, seedLabId);
      assert.equal(adminDetail.data.student.id, smokeStudentId);
      assert.equal(adminDetail.data.grade.status, "REVIEWED");
      assert.equal(adminDetail.data.grade.finalScore, 18);
      assert.equal(adminDetail.data.grade.feedback, smokeFinalizeFeedback);
      assert.ok(
        adminDetail.data.grade.adjustments.some(
          (entry) =>
            entry.reason === smokeAdjustReason &&
            entry.previousScore === 20 &&
            entry.newScore === 18,
        ),
        "grade detail should expose the audited manual adjustment",
      );

      const adminPageChecks: Array<[string, string[]]> = [
        [
          `/admin/grades?assignmentId=${smokeAssignmentId}`,
          ["Grades", smokeAssignmentTitle, "STU-2026-0001"],
        ],
        [
          `/admin/grades/${smokeStudentId}?assignmentId=${smokeAssignmentId}`,
          [
            "Super-admin override mode",
            "Grade summary",
            smokeAssignmentTitle,
            smokeFinalizeFeedback,
          ],
        ],
      ];
      for (const [path, markers] of adminPageChecks) {
        const response = await adminClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
        for (const secret of [
          smokeHiddenInput.trim(),
          smokeHiddenOutput.trim(),
          smokeHiddenResultSecret,
        ]) {
          assert.ok(
            !body.includes(secret),
            `${path} must not expose ${JSON.stringify(secret)}`,
          );
        }
      }

      const adminAdjustUrl = `/api/v1/admin/grades/${smokeStudentId}/adjust?assignmentId=${smokeAssignmentId}`;
      const missingOverrideReasonBody = await expectStatus(
        await adminClient.request(adminAdjustUrl, {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({
            scope: "ASSIGNMENT",
            newScore: 19,
            reason: smokeAdminAdjustReason,
          }),
        }),
        422,
        "POST admin override without reason",
      );
      assert.equal(
        (JSON.parse(missingOverrideReasonBody) as ErrorEnvelope).error.code,
        "OVERRIDE_REASON_REQUIRED",
      );

      const overrideBody = await expectStatus(
        await adminClient.request(adminAdjustUrl, {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({
            scope: "ASSIGNMENT",
            newScore: 19,
            reason: smokeAdminAdjustReason,
            overrideReason: smokeOverrideReason,
          }),
        }),
        200,
        "POST admin grade override",
      );
      const override = JSON.parse(overrideBody) as JsonEnvelope<{
        gradeId: string;
        grade: { status: string; finalScore: number };
      }>;
      assert.equal(override.data.grade.status, "REVIEWED");
      assert.equal(override.data.grade.finalScore, 19);
      const overrideAudit = await prisma.auditLog.findFirst({
        where: {
          action: "GRADE_OVERRIDE_MARKS_ADJUSTED",
          entityId: override.data.gradeId,
        },
      });
      assert.ok(overrideAudit, "override adjustment should be audited");
      assert.equal(overrideAudit.actorId, adminId);
      const overrideMetadata = overrideAudit.metadata as Record<
        string,
        unknown
      >;
      assert.equal(overrideMetadata.previousMarks, 18);
      assert.equal(overrideMetadata.updatedMarks, 19);
      assert.equal(overrideMetadata.reason, smokeAdminAdjustReason);
      assert.equal(overrideMetadata.overrideReason, smokeOverrideReason);

      const teacherGradesDeniedBody = await expectStatus(
        await adminClient.request(
          `/api/v1/teacher/grades?assignmentId=${smokeAssignmentId}`,
        ),
        403,
        "GET teacher grades as super admin",
      );
      assert.equal(
        (JSON.parse(teacherGradesDeniedBody) as ErrorEnvelope).error.code,
        "FORBIDDEN",
      );
    });

    console.log("\nPhase 6 admin leaderboards, reports, notifications, and search");
    await step("Phase 6 admin pages, leaderboards, weights, and rebuilds use live data", async () => {
      assert.ok(adminId, "admin id should be loaded");
      assert.ok(seedLabId, "seeded lab id should be loaded");
      assert.ok(smokeStudentId, "smoke student id should exist");
      const cseDepartment = await prisma.department.findUnique({
        where: { code: "CSE" },
        select: { id: true },
      });
      assert.ok(cseDepartment, "seeded CSE department should exist");
      const baselineAdminAuditIds = (
        await prisma.auditLog.findMany({
          where: {
            action: {
              in: [
                "LEADERBOARD_WEIGHTS_UPDATED",
                "LEADERBOARDS_REBUILT",
                "ADMIN_REPORT_EXPORTED",
              ],
            },
          },
          select: { id: true },
        })
      ).map((entry) => entry.id);

      const pageChecks: Array<[string, string[]]> = [
        [
          "/admin/leaderboards",
          ["Leaderboards", "College-wide", "Rebuild snapshot", "Easy points"],
        ],
        [
          "/admin/reports",
          ["Reports", "Analytics summary", "Leaderboard report"],
        ],
        [
          "/admin/settings",
          ["System settings", "Leaderboard scoring weights", "Easy problem points"],
        ],
        ["/notifications", ["Notifications", "Unread", "All"]],
        ["/search?q=Aarav", ["Search", "Found", "Aarav Mehta"]],
      ];
      for (const [path, markers] of pageChecks) {
        const response = await adminClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
        for (const secret of [
          smokeHiddenInput.trim(),
          smokeHiddenOutput.trim(),
          smokeHiddenResultSecret,
        ]) {
          assert.ok(
            !body.includes(secret),
            `${path} must not expose ${JSON.stringify(secret)}`,
          );
        }
      }

      const collegeBoardResponse = await adminClient.request(
        "/api/v1/admin/leaderboards?scope=COLLEGE&period=ALL_TIME&limit=50",
      );
      const collegeBoardRaw = await expectStatus(
        collegeBoardResponse,
        200,
        "GET admin college leaderboard",
      );
      assert.match(
        collegeBoardResponse.headers.get("cache-control") ?? "",
        /no-store/i,
      );
      assert.equal(
        collegeBoardResponse.headers.get("x-content-type-options"),
        "nosniff",
      );
      const collegeBoard = JSON.parse(collegeBoardRaw) as JsonEnvelope<{
        scope: string;
        scopeId: string;
        period: string;
        periodKey: string;
        totalStudents: number;
        timeZone: string;
        entries: Array<{
          rank: number;
          points: number;
          student: { id: string; studentId: string };
        }>;
      }>;
      assert.equal(collegeBoard.data.scope, "COLLEGE");
      assert.equal(collegeBoard.data.scopeId, "COLLEGE");
      assert.equal(collegeBoard.data.periodKey, "ALL");
      assert.ok(collegeBoard.data.timeZone.length > 0);
      assert.ok(collegeBoard.data.totalStudents >= 1);
      assert.ok(
        collegeBoard.data.entries.some(
          (entry) =>
            entry.student.id === smokeStudentId &&
            entry.student.studentId === "STU-2026-0001" &&
            entry.rank >= 1,
        ),
        "seeded student should appear in the college leaderboard",
      );

      const departmentBoardBody = await expectStatus(
        await adminClient.request(
          `/api/v1/admin/leaderboards?scope=DEPARTMENT&scopeId=${cseDepartment.id}&period=WEEKLY`,
        ),
        200,
        "GET admin department leaderboard",
      );
      const departmentBoard = JSON.parse(departmentBoardBody) as JsonEnvelope<{
        scopeId: string;
        entries: Array<{ student: { id: string } }>;
      }>;
      assert.equal(departmentBoard.data.scopeId, cseDepartment.id);
      assert.ok(
        departmentBoard.data.entries.some(
          (entry) => entry.student.id === smokeStudentId,
        ),
      );

      const labBoardBody = await expectStatus(
        await adminClient.request(
          `/api/v1/admin/leaderboards?scope=LAB&scopeId=${seedLabId}&period=MONTHLY`,
        ),
        200,
        "GET admin lab leaderboard",
      );
      const labBoard = JSON.parse(labBoardBody) as JsonEnvelope<{
        scope: string;
        scopeCode: string;
        entries: Array<{ student: { id: string } }>;
      }>;
      assert.equal(labBoard.data.scope, "LAB");
      assert.equal(labBoard.data.scopeCode, "LAB-PROG-1");
      assert.ok(
        labBoard.data.entries.some(
          (entry) => entry.student.id === smokeStudentId,
        ),
      );

      const unknownLabBody = await expectStatus(
        await adminClient.request(
          `/api/v1/admin/leaderboards?scope=LAB&scopeId=${randomUUID()}`,
        ),
        404,
        "GET admin unknown lab leaderboard",
      );
      assert.equal(
        (JSON.parse(unknownLabBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );

      const weightsMissingOrigin = await adminClient.request(
        "/api/v1/admin/leaderboards/weights",
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ easyPoints: 12 }),
        },
      );
      const weightsMissingOriginBody = await expectStatus(
        weightsMissingOrigin,
        403,
        "PUT admin leaderboard weights without origin",
      );
      assert.equal(
        (JSON.parse(weightsMissingOriginBody) as ErrorEnvelope).error.code,
        "CSRF_ORIGIN_MISSING",
      );

      const weightsResponse = await adminClient.request(
        "/api/v1/admin/leaderboards/weights",
        {
          method: "PUT",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({ easyPoints: 12 }),
        },
      );
      const weightsBody = await expectStatus(
        weightsResponse,
        200,
        "PUT admin leaderboard weights",
      );
      const weightsPayload = JSON.parse(weightsBody) as JsonEnvelope<{
        previous: { easyPoints: number };
        weights: { easyPoints: number };
        rebuild: { snapshots: number; computedAt: string };
      }>;
      assert.equal(weightsPayload.data.weights.easyPoints, 12);
      assert.equal(typeof weightsPayload.data.previous.easyPoints, "number");
      assert.equal(typeof weightsPayload.data.rebuild.snapshots, "number");
      const storedWeights = await prisma.systemSetting.findUniqueOrThrow({
        where: { key: "leaderboard.weights" },
      });
      assert.equal(storedWeights.updatedById, adminId);
      assert.equal(
        (storedWeights.value as { easyPoints?: number }).easyPoints,
        12,
      );

      const rebuildMissingOrigin = await adminClient.request(
        "/api/v1/admin/leaderboards/rebuild",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ scope: "COLLEGE", period: "ALL_TIME" }),
        },
      );
      const rebuildMissingOriginBody = await expectStatus(
        rebuildMissingOrigin,
        403,
        "POST admin leaderboard rebuild without origin",
      );
      assert.equal(
        (JSON.parse(rebuildMissingOriginBody) as ErrorEnvelope).error.code,
        "CSRF_ORIGIN_MISSING",
      );

      const rebuildResponse = await adminClient.request(
        "/api/v1/admin/leaderboards/rebuild",
        {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({ scope: "COLLEGE", period: "ALL_TIME" }),
        },
      );
      const rebuildBody = await expectStatus(
        rebuildResponse,
        200,
        "POST admin leaderboard rebuild",
      );
      const rebuildPayload = JSON.parse(rebuildBody) as JsonEnvelope<{
        scopes: number;
        periods: string[];
        snapshots: number;
      }>;
      assert.equal(rebuildPayload.data.scopes, 1);
      assert.deepEqual(rebuildPayload.data.periods, ["ALL_TIME"]);
      assert.ok(rebuildPayload.data.snapshots >= 1);

      const adminSearchBody = await expectStatus(
        await adminClient.request("/api/v1/search?q=Aarav&limit=10"),
        200,
        "GET admin search",
      );
      const adminSearch = JSON.parse(adminSearchBody) as JsonEnvelope<{
        role: string;
        total: number;
        groups: Array<{
          key: string;
          items: Array<{ id: string; title: string }>;
        }>;
      }>;
      assert.equal(adminSearch.data.role, "SUPER_ADMIN");
      assert.ok(adminSearch.data.total >= 1);
      assert.ok(
        adminSearch.data.groups.some(
          (group) =>
            group.key === "students" &&
            group.items.some((item) => item.id === smokeStudentId),
        ),
      );
      const adminSearchSerialized = JSON.stringify(adminSearch.data);
      assert.ok(!adminSearchSerialized.includes(smokeHiddenInput.trim()));
      assert.ok(!adminSearchSerialized.includes(smokeHiddenOutput.trim()));

      const hiddenSearchBody = await expectStatus(
        await adminClient.request(
          `/api/v1/search?q=${encodeURIComponent(smokeHiddenInput.trim())}`,
        ),
        200,
        "GET admin search for hidden test token",
      );
      const hiddenSearch = JSON.parse(hiddenSearchBody) as JsonEnvelope<{
        total: number;
        groups: unknown[];
      }>;
      assert.equal(hiddenSearch.data.total, 0);
      assert.deepEqual(hiddenSearch.data.groups, []);

      const adminAnnouncementSearchBody = await expectStatus(
        await adminClient.request("/api/v1/search?q=Welcome&limit=10"),
        200,
        "GET admin search for announcements",
      );
      const adminAnnouncementSearch = JSON.parse(
        adminAnnouncementSearchBody,
      ) as JsonEnvelope<{
        groups: Array<{
          key: string;
          items: Array<{ title: string; href: string }>;
        }>;
      }>;
      const adminAnnouncementGroup = adminAnnouncementSearch.data.groups.find(
        (group) => group.key === "announcements",
      );
      assert.ok(
        adminAnnouncementGroup?.items.some(
          (item) =>
            item.title.includes("Welcome to the 2026-2027 academic session") &&
            item.href.startsWith("/admin/announcements?q="),
        ),
        "admin search should return announcements with admin hrefs",
      );

      const adminNotificationsRaw = await expectStatus(
        await adminClient.request("/api/v1/notifications?pageSize=10"),
        200,
        "GET admin notifications",
      );
      const adminNotifications = JSON.parse(adminNotificationsRaw) as JsonEnvelope<{
        items: unknown[];
        unreadCount: number;
        meta: { page: number; pageSize: number };
      }>;
      assert.ok(Array.isArray(adminNotifications.data.items));
      assert.equal(typeof adminNotifications.data.unreadCount, "number");
      assert.equal(adminNotifications.data.meta.page, 1);
      const adminUnreadRaw = await expectStatus(
        await adminClient.request("/api/v1/notifications/unread-count"),
        200,
        "GET admin unread notification count",
      );
      const adminUnread = JSON.parse(adminUnreadRaw) as JsonEnvelope<{
        unreadCount: number;
      }>;
      assert.equal(
        adminUnread.data.unreadCount,
        adminNotifications.data.unreadCount,
      );

      for (const path of [
        "/api/v1/teacher/leaderboard",
        "/api/v1/teacher/reports?type=leaderboard",
        "/api/v1/student/leaderboard",
      ]) {
        const response = await adminClient.request(path);
        const body = await expectStatus(response, 403, `GET ${path} as admin`);
        assert.equal((JSON.parse(body) as ErrorEnvelope).error.code, "FORBIDDEN");
      }

      const newAdminAudits = await prisma.auditLog.findMany({
        where: {
          action: {
            in: [
              "LEADERBOARD_WEIGHTS_UPDATED",
              "LEADERBOARDS_REBUILT",
              "ADMIN_REPORT_EXPORTED",
            ],
          },
          ...(baselineAdminAuditIds.length > 0
            ? { id: { notIn: baselineAdminAuditIds } }
            : {}),
        },
        orderBy: { createdAt: "asc" },
      });
      const weightAudit = newAdminAudits.find(
        (entry) => entry.action === "LEADERBOARD_WEIGHTS_UPDATED",
      );
      assert.ok(weightAudit, "leaderboard weight update should be audited");
      assert.equal(weightAudit.actorId, adminId);
      assert.equal(weightAudit.entityType, "SystemSetting");
      assert.equal(
        (weightAudit.metadata as { after?: { easyPoints?: number } }).after
          ?.easyPoints,
        12,
      );
      const rebuildAudit = newAdminAudits.find(
        (entry) => entry.action === "LEADERBOARDS_REBUILT",
      );
      assert.ok(rebuildAudit, "leaderboard rebuild should be audited");
      assert.equal(rebuildAudit.actorId, adminId);
      assert.equal(rebuildAudit.entityType, "Leaderboard");
      const rebuildMetadata = rebuildAudit.metadata as {
        scope?: string;
        period?: string;
      };
      assert.equal(rebuildMetadata.scope, "COLLEGE");
      assert.equal(rebuildMetadata.period, "ALL_TIME");
      for (const entry of newAdminAudits) {
        smokeAuditLogIds.push(entry.id);
      }
    });

    await step("Phase 6 admin CSV/PDF reports contain live authorized data and audit each download", async () => {
      assert.ok(adminId, "admin id should be loaded");
      assert.ok(seedLabId, "seeded lab id should be loaded");
      const baselineReportAuditIds = (
        await prisma.auditLog.findMany({
          where: { action: "ADMIN_REPORT_EXPORTED" },
          select: { id: true },
        })
      ).map((entry) => entry.id);

      const leaderboardCsvResponse = await adminClient.request(
        "/api/v1/admin/reports?type=leaderboard&format=csv&scope=COLLEGE&period=ALL_TIME",
      );
      const leaderboardCsvBytes = new Uint8Array(
        await leaderboardCsvResponse.arrayBuffer(),
      );
      assert.equal(
        leaderboardCsvResponse.status,
        200,
        "admin leaderboard CSV report",
      );
      assert.equal(
        leaderboardCsvResponse.headers.get("content-type"),
        "text/csv; charset=utf-8",
      );
      assert.match(
        leaderboardCsvResponse.headers.get("content-disposition") ?? "",
        /^attachment; filename="leaderboard-college-all_time-\d{4}-\d{2}-\d{2}\.csv"$/,
      );
      assert.equal(
        leaderboardCsvResponse.headers.get("x-content-type-options"),
        "nosniff",
      );
      assert.equal(
        leaderboardCsvResponse.headers.get("cache-control"),
        "private, no-store, max-age=0",
      );
      assert.ok(
        leaderboardCsvBytes[0] === 0xef &&
          leaderboardCsvBytes[1] === 0xbb &&
          leaderboardCsvBytes[2] === 0xbf,
        "admin leaderboard CSV should include a UTF-8 BOM",
      );
      const leaderboardCsv = new TextDecoder("utf-8", {
        ignoreBOM: true,
      }).decode(leaderboardCsvBytes);
      assert.ok(
        leaderboardCsv.includes(
          "Rank,Student ID,Roll Number,Student Name,Department Code,Department,Points",
        ),
      );
      assert.ok(leaderboardCsv.includes("STU-2026-0001"));
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
      ]) {
        assert.ok(
          !leaderboardCsv.includes(secret),
          "admin leaderboard CSV must not expose hidden tests",
        );
      }

      const leaderboardPdfResponse = await adminClient.request(
        `/api/v1/admin/reports?type=leaderboard&format=pdf&scope=LAB&scopeId=${seedLabId}&period=ALL_TIME`,
      );
      const leaderboardPdfBytes = new Uint8Array(
        await leaderboardPdfResponse.arrayBuffer(),
      );
      assert.equal(
        leaderboardPdfResponse.status,
        200,
        "admin leaderboard PDF report",
      );
      assert.equal(
        leaderboardPdfResponse.headers.get("content-type"),
        "application/pdf",
      );
      assert.match(
        leaderboardPdfResponse.headers.get("content-disposition") ?? "",
        /^attachment; filename="leaderboard-lab-[a-z0-9-]+-all_time-\d{4}-\d{2}-\d{2}\.pdf"$/,
      );
      assert.equal(
        leaderboardPdfResponse.headers.get("x-content-type-options"),
        "nosniff",
      );
      const leaderboardPdfText =
        new TextDecoder("latin1").decode(leaderboardPdfBytes);
      assert.ok(leaderboardPdfText.startsWith("%PDF-1.4"));
      assert.ok(leaderboardPdfText.includes("Leaderboard"));
      assert.ok(leaderboardPdfText.includes("LAB-PROG-1"));
      for (const secret of [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
      ]) {
        assert.ok(
          !leaderboardPdfText.includes(secret),
          "admin leaderboard PDF must not expose hidden tests",
        );
      }

      const reportCsvChecks: Array<{
        type: string;
        markers: string[];
      }> = [
        {
          type: "department-performance",
          markers: ["Department Code,Department,Students", "CSE"],
        },
        {
          type: "lab-performance",
          markers: ["Lab Code,Lab,Status", "LAB-PROG-1"],
        },
        {
          type: "analytics-summary",
          markers: ["Category,Metric,Value", "Students total"],
        },
      ];
      for (const check of reportCsvChecks) {
        const response = await adminClient.request(
          `/api/v1/admin/reports?type=${check.type}&format=csv&scope=COLLEGE`,
        );
        const bytes = new Uint8Array(await response.arrayBuffer());
        assert.equal(response.status, 200, `admin ${check.type} CSV report`);
        assert.equal(response.headers.get("content-type"), "text/csv; charset=utf-8");
        assert.ok(
          bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
          `admin ${check.type} CSV should include a UTF-8 BOM`,
        );
        const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
        for (const marker of check.markers) {
          assert.ok(
            text.includes(marker),
            `admin ${check.type} CSV should include ${JSON.stringify(marker)}`,
          );
        }
        for (const secret of [
          smokeHiddenInput.trim(),
          smokeHiddenOutput.trim(),
          smokeHiddenResultSecret,
        ]) {
          assert.ok(
            !text.includes(secret),
            `admin ${check.type} CSV must not expose hidden tests`,
          );
        }
      }

      const summaryPdfResponse = await adminClient.request(
        "/api/v1/admin/reports?type=analytics-summary&format=pdf&scope=COLLEGE",
      );
      const summaryPdfBytes = new Uint8Array(
        await summaryPdfResponse.arrayBuffer(),
      );
      assert.equal(summaryPdfResponse.status, 200, "admin summary PDF report");
      assert.equal(
        summaryPdfResponse.headers.get("content-type"),
        "application/pdf",
      );
      assert.match(
        summaryPdfResponse.headers.get("content-disposition") ?? "",
        /^attachment; filename="analytics-summary-\d{4}-\d{2}-\d{2}\.pdf"$/,
      );
      const summaryPdfText = new TextDecoder("latin1").decode(summaryPdfBytes);
      assert.ok(summaryPdfText.startsWith("%PDF-1.4"));
      assert.ok(summaryPdfText.includes("College Analytics Summary"));

      const unknownLabBody = await expectStatus(
        await adminClient.request(
          `/api/v1/admin/reports?type=leaderboard&format=csv&scope=LAB&scopeId=${randomUUID()}`,
        ),
        404,
        "GET admin report for unknown lab",
      );
      assert.equal(
        (JSON.parse(unknownLabBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );

      const newReportAudits = await prisma.auditLog.findMany({
        where: {
          action: "ADMIN_REPORT_EXPORTED",
          ...(baselineReportAuditIds.length > 0
            ? { id: { notIn: baselineReportAuditIds } }
            : {}),
        },
        orderBy: { createdAt: "asc" },
      });
      assert.equal(newReportAudits.length, 6);
      const reportKinds = newReportAudits.map((entry) => {
        const metadata = entry.metadata as {
          type?: string;
          format?: string;
          rowCount?: number;
        };
        return `${metadata.type}:${metadata.format}:${typeof metadata.rowCount}`;
      });
      assert.deepEqual(
        reportKinds.sort(),
        [
          "analytics-summary:csv:number",
          "analytics-summary:pdf:number",
          "department-performance:csv:number",
          "lab-performance:csv:number",
          "leaderboard:csv:number",
          "leaderboard:pdf:number",
        ].sort(),
      );
      for (const entry of newReportAudits) {
        assert.equal(entry.actorId, adminId);
        assert.equal(entry.entityType, "Report");
        smokeAuditLogIds.push(entry.id);
      }
    });

    console.log("\nStudent role");
    const studentClient = new HttpClient(baseUrl, smokeIp);
    await step("student signs in, sees student pages, and is blocked from admin/teacher pages", async () => {
      await loginOrThrow(studentClient, STUDENT_EMAIL, demoPassword, "student login");

      const me = await studentClient.request("/api/v1/me");
      const meBody = await expectStatus(me, 200, "GET /api/v1/me (student)");
      const mePayload = JSON.parse(meBody) as JsonEnvelope<{
        id: string;
        role: string;
        student: { studentId: string } | null;
      }>;
      studentUserId = mePayload.data.id;
      assert.equal(mePayload.data.role, "STUDENT");
      assert.equal(mePayload.data.student?.studentId, "STU-2026-0001");

      await expectStatus(
        await studentClient.request("/student/dashboard"),
        200,
        "GET /student/dashboard as student",
      );
      await expectStatus(
        await studentClient.request("/student/profile"),
        200,
        "GET /student/profile as student",
      );
      await expectRedirect(
        await studentClient.request("/admin/dashboard"),
        "/student/dashboard",
        "GET /admin/dashboard as student",
      );
      await expectRedirect(
        await studentClient.request("/teacher/dashboard"),
        "/student/dashboard",
        "GET /teacher/dashboard as student",
      );
    });

    await step("student cannot read admin management APIs", async () => {
      for (const path of [
        "/api/v1/admin/students",
        "/api/v1/admin/labs",
        "/api/v1/admin/audit-logs",
        "/api/v1/admin/analytics",
      ]) {
        const response = await studentClient.request(path);
        const body = await expectStatus(response, 403, `GET ${path} as student`);
        assert.equal((JSON.parse(body) as ErrorEnvelope).error.code, "FORBIDDEN");
      }
    });

    await step("student sees published targeted assignments without hidden tests", async () => {
      assert.ok(smokeAssignmentId, "smoke assignment id must exist");
      assert.ok(smokeDraftAssignmentId, "smoke draft assignment id must exist");

      const teacherBlock = await studentClient.request(
        "/api/v1/teacher/assignments",
      );
      const teacherBlockBody = await expectStatus(
        teacherBlock,
        403,
        "GET teacher assignments as student",
      );
      assert.equal(
        (JSON.parse(teacherBlockBody) as ErrorEnvelope).error.code,
        "FORBIDDEN",
      );

      const listBody = await expectStatus(
        await studentClient.request("/api/v1/student/assignments"),
        200,
        "GET /api/v1/student/assignments",
      );
      const listPayload = JSON.parse(listBody) as JsonEnvelope<
        Array<{ id: string; title: string; lab: { code: string } }>
      >;
      const smokeListItem = listPayload.data.find(
        (entry) => entry.id === smokeAssignmentId,
      );
      assert.ok(
        smokeListItem,
        "published smoke assignment should be visible to the enrolled student",
      );
      assert.equal(smokeListItem.title, smokeAssignmentTitle);
      assert.ok(
        listPayload.data.some(
          (entry) => entry.title === "Loops and Number Basics",
        ),
        "seeded published assignment should be visible to the student",
      );
      assert.ok(
        !listPayload.data.some((entry) => entry.id === smokeDraftAssignmentId),
        "draft assignment must not be listed for students",
      );

      const draftDetail = await studentClient.request(
        `/api/v1/student/assignments/${smokeDraftAssignmentId}`,
      );
      const draftDetailBody = await expectStatus(
        draftDetail,
        404,
        "GET draft assignment as student",
      );
      assert.equal(
        (JSON.parse(draftDetailBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );

      const detailResponse = await studentClient.request(
        `/api/v1/student/assignments/${smokeAssignmentId}`,
      );
      const detailRaw = await expectStatus(
        detailResponse,
        200,
        "GET published smoke assignment as student",
      );
      assert.ok(
        !detailRaw.includes(smokeHiddenInput.trim()),
        "hidden test input must not be exposed to students",
      );
      assert.ok(
        !detailRaw.includes(smokeHiddenOutput.trim()),
        "hidden test output must not be exposed to students",
      );
      assert.ok(
        !detailRaw.includes("isHidden"),
        "hidden test metadata must not be exposed to students",
      );
      const detail = (
        JSON.parse(detailRaw) as JsonEnvelope<{
          id: string;
          title: string;
          totalPoints: number;
          questions: Array<{
            problem: {
              testCases: Array<{ input: string }>;
              hiddenTestCount: number;
            };
          }>;
        }>
      ).data;
      assert.equal(detail.title, smokeAssignmentTitle);
      assert.equal(detail.totalPoints, 20);
      assert.equal(detail.questions[0]?.problem.hiddenTestCount, 1);
      assert.deepEqual(
        detail.questions[0]?.problem.testCases.map((entry) => entry.input),
        ["visible-input\n"],
      );
    });

    await step("student phase 4 workspace pages and APIs use live scoped data", async () => {
      assert.ok(smokeAssignmentId, "smoke assignment id must exist");
      assert.ok(smokeProblemSlug, "smoke problem slug must exist");

      const pageChecks: Array<[string, string[]]> = [
        ["/student/dashboard", ["Welcome back", "Solved problems", "Upcoming deadlines"]],
        ["/student/problems", ["Problems", smokeProblemTitle]],
        ["/student/assignments", ["Assignments", smokeAssignmentTitle]],
        ["/student/labs", ["Labs", "LAB-PROG-1"]],
        ["/student/submissions", ["Submissions"]],
        ["/student/profile", ["Profile"]],
        [
          `/student/problems/${smokeProblemSlug}?assignmentId=${smokeAssignmentId}`,
          [smokeProblemTitle, "Sample tests", "Submit"],
        ],
      ];
      for (const [path, markers] of pageChecks) {
        const response = await studentClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
        assert.ok(
          !body.includes(smokeHiddenInput.trim()),
          `${path} must not expose hidden test input`,
        );
        assert.ok(
          !body.includes(smokeHiddenOutput.trim()),
          `${path} must not expose hidden test output`,
        );
      }

      const dashboardRaw = await expectStatus(
        await studentClient.request("/api/v1/student/dashboard"),
        200,
        "GET /api/v1/student/dashboard",
      );
      const dashboard = JSON.parse(dashboardRaw) as JsonEnvelope<{
        profile: { studentId: string };
        stats: {
          totalSubmissions: number;
          solvedProblems: number;
          attemptedProblems: number;
        };
      }>;
      assert.equal(dashboard.data.profile.studentId, "STU-2026-0001");
      assert.equal(typeof dashboard.data.stats.totalSubmissions, "number");
      assert.equal(typeof dashboard.data.stats.solvedProblems, "number");
      assert.equal(typeof dashboard.data.stats.attemptedProblems, "number");

      const problemsRaw = await expectStatus(
        await studentClient.request("/api/v1/student/problems"),
        200,
        "GET /api/v1/student/problems",
      );
      assert.ok(!problemsRaw.includes(smokeHiddenInput.trim()));
      assert.ok(!problemsRaw.includes(smokeHiddenOutput.trim()));
      assert.ok(!problemsRaw.includes("isHidden"));
      const problems = JSON.parse(problemsRaw) as JsonEnvelope<
        Array<{ id: string; hiddenTestCount: number }>
      >;
      const listedProblem = problems.data.find((entry) => entry.id === smokeProblemId);
      assert.ok(listedProblem, "smoke problem should be listed for the student");
      assert.equal(listedProblem.hiddenTestCount, 1);

      const workspacePath = `/api/v1/student/problems/${smokeProblemSlug}?assignmentId=${smokeAssignmentId}`;
      const workspaceRaw = await expectStatus(
        await studentClient.request(workspacePath),
        200,
        `GET ${workspacePath}`,
      );
      assert.ok(!workspaceRaw.includes(smokeHiddenInput.trim()));
      assert.ok(!workspaceRaw.includes(smokeHiddenOutput.trim()));
      assert.ok(!workspaceRaw.includes("isHidden"));
      const workspace = JSON.parse(workspaceRaw) as JsonEnvelope<{
        problem: { testCases: Array<{ input: string }>; hiddenTestCount: number };
        supportedLanguages: string[];
        permissions: { canRun: boolean; canSubmit: boolean };
      }>;
      assert.deepEqual(
        workspace.data.problem.testCases.map((entry) => entry.input),
        ["visible-input\n"],
      );
      assert.equal(workspace.data.problem.hiddenTestCount, 1);
      assert.deepEqual(workspace.data.supportedLanguages, [
        "PYTHON",
        "C",
        "CPP",
        "JAVA",
        "JAVASCRIPT",
      ]);
      assert.equal(workspace.data.permissions.canRun, true);
      assert.equal(workspace.data.permissions.canSubmit, true);

      const labsRaw = await expectStatus(
        await studentClient.request("/api/v1/student/labs"),
        200,
        "GET /api/v1/student/labs",
      );
      const labs = JSON.parse(labsRaw) as JsonEnvelope<Array<{ code: string }>>;
      assert.ok(labs.data.some((entry) => entry.code === "LAB-PROG-1"));

      const submissionsRaw = await expectStatus(
        await studentClient.request("/api/v1/student/submissions"),
        200,
        "GET /api/v1/student/submissions",
      );
      const submissions = JSON.parse(submissionsRaw) as JsonEnvelope<unknown[]>;
      assert.ok(Array.isArray(submissions.data));

      const missingSubmission = await studentClient.request(
        "/api/v1/student/submissions/00000000-0000-4000-8000-000000000000",
      );
      const missingBody = await expectStatus(
        missingSubmission,
        404,
        "GET unknown student submission",
      );
      assert.equal((JSON.parse(missingBody) as ErrorEnvelope).error.code, "NOT_FOUND");
    });

    console.log("\nPhase 6 student leaderboard, notifications, and search");
    await step("Phase 6 student leaderboard, shared pages, search, and notifications stay scoped", async () => {
      assert.ok(studentUserId, "student user id should be loaded");
      assert.ok(smokeStudentId, "smoke student id should exist");
      assert.ok(seedLabId, "seeded lab id should be loaded");
      assert.ok(seedAssignmentId, "seeded assignment id should be loaded");
      assert.ok(smokeDraftAssignmentId, "smoke draft assignment id must exist");
      const cse = await prisma.department.findUniqueOrThrow({
        where: { code: "CSE" },
        select: { id: true },
      });
      const ece = await prisma.department.findUniqueOrThrow({
        where: { code: "ECE" },
        select: { id: true },
      });
      const draftLab = await prisma.lab.findUniqueOrThrow({
        where: { code: "LAB-NET-1" },
        select: { id: true },
      });

      const pageChecks: Array<[string, string[]]> = [
        [
          "/student/leaderboard",
          [
            "Leaderboard",
            "Your standing",
            "Rank",
            "Total points",
            "STU-2026-0001",
          ],
        ],
        [
          "/student/leaderboard?scope=DEPARTMENT&period=ALL_TIME",
          ["Your standing", "CSE"],
        ],
        [
          `/student/leaderboard?scope=LAB&scopeId=${seedLabId}&period=WEEKLY`,
          ["Your standing", "LAB-PROG-1"],
        ],
        ["/notifications", ["Notifications", "Unread", "All"]],
        [
          "/search?q=Loops",
          ["Search", "Found", "Loops and Number Basics"],
        ],
      ];
      for (const [path, markers] of pageChecks) {
        const response = await studentClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
        for (const secret of [
          smokeHiddenInput.trim(),
          smokeHiddenOutput.trim(),
          smokeHiddenResultSecret,
        ]) {
          assert.ok(
            !body.includes(secret),
            `${path} must not expose ${JSON.stringify(secret)}`,
          );
        }
      }

      const collegeBoardResponse = await studentClient.request(
        "/api/v1/student/leaderboard?scope=COLLEGE&period=ALL_TIME&limit=50",
      );
      const collegeBoardRaw = await expectStatus(
        collegeBoardResponse,
        200,
        "GET student college leaderboard",
      );
      assert.match(
        collegeBoardResponse.headers.get("cache-control") ?? "",
        /no-store/i,
      );
      assert.equal(
        collegeBoardResponse.headers.get("x-content-type-options"),
        "nosniff",
      );
      const collegeBoard = JSON.parse(collegeBoardRaw) as JsonEnvelope<{
        scope: string;
        scopeId: string;
        periodKey: string;
        totalStudents: number;
        ownStudentId: string;
        ownEntry: {
          rank: number;
          points: number;
          isCurrentStudent: boolean;
          student: { id: string; studentId: string };
        } | null;
        entries: Array<{
          rank: number;
          isCurrentStudent: boolean;
          student: { id: string; studentId: string };
        }>;
      }>;
      assert.equal(collegeBoard.data.scope, "COLLEGE");
      assert.equal(collegeBoard.data.scopeId, "COLLEGE");
      assert.equal(collegeBoard.data.periodKey, "ALL");
      assert.ok(collegeBoard.data.totalStudents >= 1);
      assert.equal(collegeBoard.data.ownStudentId, smokeStudentId);
      assert.ok(collegeBoard.data.ownEntry, "student should have an own entry");
      assert.equal(collegeBoard.data.ownEntry.student.id, smokeStudentId);
      assert.equal(collegeBoard.data.ownEntry.student.studentId, "STU-2026-0001");
      assert.equal(collegeBoard.data.ownEntry.isCurrentStudent, true);
      assert.ok(collegeBoard.data.ownEntry.rank >= 1);
      assert.ok(
        collegeBoard.data.entries.some(
          (entry) =>
            entry.student.id === smokeStudentId && entry.isCurrentStudent,
        ),
        "student leaderboard entries should highlight the current student",
      );
      assert.ok(!collegeBoardRaw.includes(smokeHiddenInput.trim()));
      assert.ok(!collegeBoardRaw.includes(smokeHiddenOutput.trim()));

      const departmentBoardBody = await expectStatus(
        await studentClient.request(
          "/api/v1/student/leaderboard?scope=DEPARTMENT&period=ALL_TIME",
        ),
        200,
        "GET student department leaderboard",
      );
      const departmentBoard = JSON.parse(departmentBoardBody) as JsonEnvelope<{
        scope: string;
        scopeId: string;
        scopeCode: string | null;
        ownEntry: { student: { id: string } } | null;
        entries: Array<{ student: { id: string } }>;
      }>;
      assert.equal(departmentBoard.data.scope, "DEPARTMENT");
      assert.equal(departmentBoard.data.scopeId, cse.id);
      assert.equal(departmentBoard.data.scopeCode, "CSE");
      assert.equal(departmentBoard.data.ownEntry?.student.id, smokeStudentId);
      assert.ok(
        departmentBoard.data.entries.some(
          (entry) => entry.student.id === smokeStudentId,
        ),
      );

      const labBoardBody = await expectStatus(
        await studentClient.request(
          `/api/v1/student/leaderboard?scope=LAB&scopeId=${seedLabId}&period=WEEKLY`,
        ),
        200,
        "GET student lab leaderboard",
      );
      const labBoard = JSON.parse(labBoardBody) as JsonEnvelope<{
        scope: string;
        scopeId: string;
        scopeCode: string | null;
        ownEntry: { student: { id: string } } | null;
        entries: Array<{ student: { id: string } }>;
      }>;
      assert.equal(labBoard.data.scope, "LAB");
      assert.equal(labBoard.data.scopeId, seedLabId);
      assert.equal(labBoard.data.scopeCode, "LAB-PROG-1");
      assert.equal(labBoard.data.ownEntry?.student.id, smokeStudentId);
      assert.ok(
        labBoard.data.entries.some(
          (entry) => entry.student.id === smokeStudentId,
        ),
      );

      const crossDepartmentBody = await expectStatus(
        await studentClient.request(
          `/api/v1/student/leaderboard?scope=DEPARTMENT&scopeId=${ece.id}`,
        ),
        404,
        "GET student cross-department leaderboard",
      );
      assert.equal(
        (JSON.parse(crossDepartmentBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );
      const crossLabBody = await expectStatus(
        await studentClient.request(
          `/api/v1/student/leaderboard?scope=LAB&scopeId=${draftLab.id}`,
        ),
        404,
        "GET student unenrolled lab leaderboard",
      );
      assert.equal(
        (JSON.parse(crossLabBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );
      const missingLabBody = await expectStatus(
        await studentClient.request(
          "/api/v1/student/leaderboard?scope=LAB",
        ),
        422,
        "GET student lab leaderboard without scopeId",
      );
      assert.equal(
        (JSON.parse(missingLabBody) as ErrorEnvelope).error.code,
        "VALIDATION_ERROR",
      );

      for (const path of [
        "/api/v1/admin/leaderboards",
        "/api/v1/admin/reports?type=analytics-summary&format=csv",
        "/api/v1/teacher/leaderboard",
        "/api/v1/teacher/reports?type=leaderboard&format=csv",
      ]) {
        const response = await studentClient.request(path);
        const body = await expectStatus(response, 403, `GET ${path} as student`);
        assert.equal((JSON.parse(body) as ErrorEnvelope).error.code, "FORBIDDEN");
      }
      const weightsBody = await expectStatus(
        await studentClient.request("/api/v1/admin/leaderboards/weights", {
          method: "PUT",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({ easyPoints: 15 }),
        }),
        403,
        "PUT admin leaderboard weights as student",
      );
      assert.equal(
        (JSON.parse(weightsBody) as ErrorEnvelope).error.code,
        "FORBIDDEN",
      );
      const rebuildBody = await expectStatus(
        await studentClient.request("/api/v1/admin/leaderboards/rebuild", {
          method: "POST",
          headers: { origin: baseUrl, "content-type": "application/json" },
          body: JSON.stringify({}),
        }),
        403,
        "POST admin leaderboard rebuild as student",
      );
      assert.equal(
        (JSON.parse(rebuildBody) as ErrorEnvelope).error.code,
        "FORBIDDEN",
      );

      const studentSearchBody = await expectStatus(
        await studentClient.request("/api/v1/search?q=Loops&limit=10"),
        200,
        "GET student search for assignments",
      );
      const studentSearch = JSON.parse(studentSearchBody) as JsonEnvelope<{
        role: string;
        total: number;
        groups: Array<{
          key: string;
          items: Array<{ id: string; title: string; href: string }>;
        }>;
      }>;
      assert.equal(studentSearch.data.role, "STUDENT");
      assert.ok(studentSearch.data.total >= 1);
      assert.ok(
        studentSearch.data.groups.every((group) =>
          ["assignments", "problems", "labs", "announcements"].includes(
            group.key,
          ),
        ),
        "student search must not return admin or teacher-only groups",
      );
      const assignmentGroup = studentSearch.data.groups.find(
        (group) => group.key === "assignments",
      );
      assert.ok(
        assignmentGroup?.items.some(
          (item) =>
            item.id === seedAssignmentId &&
            item.title === "Loops and Number Basics" &&
            item.href === `/student/assignments/${seedAssignmentId}`,
        ),
        "student search should include the targeted seeded assignment",
      );
      const studentSearchSerialized = JSON.stringify(studentSearch.data);
      assert.ok(!studentSearchSerialized.includes(smokeHiddenInput.trim()));
      assert.ok(!studentSearchSerialized.includes(smokeHiddenOutput.trim()));

      const labSearchBody = await expectStatus(
        await studentClient.request("/api/v1/search?q=LAB-PROG-1"),
        200,
        "GET student search for enrolled lab",
      );
      const labSearch = JSON.parse(labSearchBody) as JsonEnvelope<{
        groups: Array<{
          key: string;
          items: Array<{ id: string; href: string }>;
        }>;
      }>;
      const labGroup = labSearch.data.groups.find(
        (group) => group.key === "labs",
      );
      assert.ok(
        labGroup?.items.some(
          (item) => item.id === seedLabId && item.href === "/student/labs",
        ),
        "student search should include enrolled labs only",
      );
      const unenrolledLabSearchBody = await expectStatus(
        await studentClient.request("/api/v1/search?q=LAB-NET-1"),
        200,
        "GET student search for unenrolled lab",
      );
      const unenrolledLabSearch = JSON.parse(
        unenrolledLabSearchBody,
      ) as JsonEnvelope<{ total: number; groups: unknown[] }>;
      assert.equal(unenrolledLabSearch.data.total, 0);
      assert.deepEqual(unenrolledLabSearch.data.groups, []);

      const draftSearchBody = await expectStatus(
        await studentClient.request(
          `/api/v1/search?q=${encodeURIComponent(`Smoke Draft Assignment ${smokeSuffix}`)}`,
        ),
        200,
        "GET student search for draft assignment",
      );
      const draftSearch = JSON.parse(draftSearchBody) as JsonEnvelope<{
        total: number;
        groups: unknown[];
      }>;
      assert.equal(draftSearch.data.total, 0);
      assert.deepEqual(draftSearch.data.groups, []);
      const hiddenStudentSearchBody = await expectStatus(
        await studentClient.request(
          `/api/v1/search?q=${encodeURIComponent(smokeHiddenInput.trim())}`,
        ),
        200,
        "GET student search for hidden test token",
      );
      const hiddenStudentSearch = JSON.parse(
        hiddenStudentSearchBody,
      ) as JsonEnvelope<{ total: number; groups: unknown[] }>;
      assert.equal(hiddenStudentSearch.data.total, 0);
      assert.deepEqual(hiddenStudentSearch.data.groups, []);

      const studentNotice = await prisma.notification.findUniqueOrThrow({
        where: { dedupeKey: `${smokeNotificationPrefix}-student-a` },
      });
      assert.equal(studentNotice.userId, studentUserId);
      const teacherNotice = await prisma.notification.findUniqueOrThrow({
        where: { dedupeKey: `${smokeNotificationPrefix}-teacher-a` },
      });
      const studentUnreadBeforeRaw = await expectStatus(
        await studentClient.request("/api/v1/notifications/unread-count"),
        200,
        "GET student unread count before read",
      );
      const studentUnreadBefore = (
        JSON.parse(studentUnreadBeforeRaw) as JsonEnvelope<{
          unreadCount: number;
        }>
      ).data.unreadCount;
      assert.ok(studentUnreadBefore >= 1);

      const unreadListRaw = await expectStatus(
        await studentClient.request(
          "/api/v1/notifications?unreadOnly=true&pageSize=100",
        ),
        200,
        "GET student unread notifications",
      );
      const unreadList = JSON.parse(unreadListRaw) as JsonEnvelope<{
        items: Array<{
          id: string;
          title: string;
          read: boolean;
          link: string | null;
          type: string;
        }>;
        unreadCount: number;
      }>;
      assert.equal(unreadList.data.unreadCount, studentUnreadBefore);
      assert.ok(
        unreadList.data.items.some(
          (item) =>
            item.id === studentNotice.id &&
            item.title === studentNotice.title &&
            item.read === false &&
            item.link === "/notifications" &&
            item.type === "SYSTEM",
        ),
        "student notification list should include the unread notice",
      );

      const readWithoutOrigin = await studentClient.request(
        `/api/v1/notifications/${studentNotice.id}/read`,
        { method: "POST" },
      );
      const readWithoutOriginBody = await expectStatus(
        readWithoutOrigin,
        403,
        "POST student notification read without origin",
      );
      assert.equal(
        (JSON.parse(readWithoutOriginBody) as ErrorEnvelope).error.code,
        "CSRF_ORIGIN_MISSING",
      );
      const foreignReadRaw = await studentClient.request(
        `/api/v1/notifications/${teacherNotice.id}/read`,
        { method: "POST", headers: { origin: baseUrl } },
      );
      const foreignReadBody = await expectStatus(
        foreignReadRaw,
        404,
        "POST student read of teacher notification",
      );
      assert.equal(
        (JSON.parse(foreignReadBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );
      const markStudentNoticeRaw = await expectStatus(
        await studentClient.request(
          `/api/v1/notifications/${studentNotice.id}/read`,
          { method: "POST", headers: { origin: baseUrl } },
        ),
        200,
        "POST student mark own notification read",
      );
      const markStudentNotice = JSON.parse(
        markStudentNoticeRaw,
      ) as JsonEnvelope<{
        id: string;
        read: boolean;
        readAt: string | null;
      }>;
      assert.equal(markStudentNotice.data.id, studentNotice.id);
      assert.equal(markStudentNotice.data.read, true);
      assert.ok(markStudentNotice.data.readAt);
      const unreadAfterOneRaw = await expectStatus(
        await studentClient.request("/api/v1/notifications/unread-count"),
        200,
        "GET student unread count after marking one read",
      );
      const unreadAfterOne = (
        JSON.parse(unreadAfterOneRaw) as JsonEnvelope<{
          unreadCount: number;
        }>
      ).data.unreadCount;
      assert.equal(unreadAfterOne, studentUnreadBefore - 1);

      const studentNoticeB = await prisma.notification.create({
        data: {
          userId: studentUserId,
          type: "GRADE",
          title: `Smoke Phase 6 student notice B ${smokeSuffix}`,
          body: "Second student notification smoke body",
          link: "/notifications",
          dedupeKey: `${smokeNotificationPrefix}-student-b`,
        },
      });
      const readAllWithoutOrigin = await studentClient.request(
        "/api/v1/notifications/read-all",
        { method: "POST" },
      );
      const readAllWithoutOriginBody = await expectStatus(
        readAllWithoutOrigin,
        403,
        "POST student notifications read-all without origin",
      );
      assert.equal(
        (JSON.parse(readAllWithoutOriginBody) as ErrorEnvelope).error.code,
        "CSRF_ORIGIN_MISSING",
      );
      const readAllRaw = await expectStatus(
        await studentClient.request("/api/v1/notifications/read-all", {
          method: "POST",
          headers: { origin: baseUrl },
        }),
        200,
        "POST student notifications read-all",
      );
      const readAll = JSON.parse(readAllRaw) as JsonEnvelope<{
        updated: number;
        unreadCount: number;
      }>;
      assert.ok(readAll.data.updated >= 1);
      assert.equal(readAll.data.unreadCount, 0);
      const unreadAfterAllBody = await expectStatus(
        await studentClient.request(
          "/api/v1/notifications?unreadOnly=true&pageSize=100",
        ),
        200,
        "GET student unread notifications after read-all",
      );
      const unreadAfterAll = JSON.parse(unreadAfterAllBody) as JsonEnvelope<{
        items: unknown[];
        unreadCount: number;
      }>;
      assert.equal(unreadAfterAll.data.items.length, 0);
      assert.equal(unreadAfterAll.data.unreadCount, 0);
      const allNotificationsBody = await expectStatus(
        await studentClient.request("/api/v1/notifications?pageSize=100"),
        200,
        "GET student all notifications after read-all",
      );
      const allNotifications = JSON.parse(allNotificationsBody) as JsonEnvelope<{
        items: Array<{ id: string; read: boolean }>;
      }>;
      assert.ok(
        allNotifications.data.items.some(
          (item) => item.id === studentNotice.id && item.read === true,
        ),
      );
      assert.ok(
        allNotifications.data.items.some(
          (item) => item.id === studentNoticeB.id && item.read === true,
        ),
      );
    });

    await step("student evaluation reveals only own finalized grade with no hidden tests or internal notes", async () => {
      assert.ok(smokeAssignmentId, "smoke assignment id must exist");
      assert.ok(smokeDraftAssignmentId, "smoke draft assignment id must exist");
      assert.ok(smokeStudentId, "smoke student id must exist");

      const forbiddenPaths = [
        `/api/v1/teacher/grades?assignmentId=${smokeAssignmentId}`,
        "/api/v1/teacher/submissions",
        "/api/v1/teacher/analytics",
        "/api/v1/teacher/exports?type=lab-performance&format=csv",
        "/api/v1/admin/grades",
      ];
      for (const path of forbiddenPaths) {
        const response = await studentClient.request(path);
        const body = await expectStatus(response, 403, `GET ${path} as student`);
        assert.equal(
          (JSON.parse(body) as ErrorEnvelope).error.code,
          "FORBIDDEN",
        );
      }
      const adjustBlockBody = await expectStatus(
        await studentClient.request(
          `/api/v1/teacher/grades/${smokeStudentId}/adjust?assignmentId=${smokeAssignmentId}`,
          {
            method: "POST",
            headers: { origin: baseUrl, "content-type": "application/json" },
            body: JSON.stringify({
              scope: "ASSIGNMENT",
              newScore: 20,
              reason: "student must not adjust marks",
            }),
          },
        ),
        403,
        "POST teacher adjust as student",
      );
      assert.equal(
        (JSON.parse(adjustBlockBody) as ErrorEnvelope).error.code,
        "FORBIDDEN",
      );

      const sensitiveMarkers = [
        smokeHiddenInput.trim(),
        smokeHiddenOutput.trim(),
        smokeHiddenResultSecret,
        smokeGradedStdout,
        smokeGradedStderr,
        smokeAdjustReason,
        smokeAdminAdjustReason,
        smokeOverrideReason,
        "print('smoke accepted')",
      ];

      const listRaw = await expectStatus(
        await studentClient.request("/api/v1/student/grades?page=1&pageSize=20"),
        200,
        "GET /api/v1/student/grades",
      );
      for (const secret of sensitiveMarkers) {
        assert.ok(
          !listRaw.includes(secret),
          `student grades API must not expose ${JSON.stringify(secret)}`,
        );
      }
      const gradeList = JSON.parse(listRaw) as JsonEnvelope<{
        student: { id: string; studentId: string };
        items: Array<{
          id: string;
          assignmentId: string;
          assignmentTitle: string;
          status: string;
          marksVisible: boolean;
          totalPoints: number;
          finalScore: number | null;
          autoScore: number | null;
          feedback: string | null;
          gradingMethod: string | null;
        }>;
      }>;
      assert.equal(gradeList.data.student.id, smokeStudentId);
      assert.equal(gradeList.data.student.studentId, "STU-2026-0001");
      const listedGrade = gradeList.data.items.find(
        (entry) => entry.assignmentId === smokeAssignmentId,
      );
      assert.ok(listedGrade, "own finalized smoke grade should be listed");
      assert.equal(listedGrade.assignmentTitle, smokeAssignmentTitle);
      assert.equal(listedGrade.status, "REVIEWED");
      assert.equal(listedGrade.marksVisible, true);
      assert.equal(listedGrade.totalPoints, 20);
      assert.equal(listedGrade.finalScore, 19);
      assert.equal(listedGrade.autoScore, 20);
      assert.equal(listedGrade.feedback, smokeFinalizeFeedback);
      assert.equal(listedGrade.gradingMethod, "MANUAL");

      const detailRaw = await expectStatus(
        await studentClient.request(
          `/api/v1/student/grades/${smokeAssignmentId}`,
        ),
        200,
        "GET /api/v1/student/grades/[assignmentId]",
      );
      for (const secret of sensitiveMarkers) {
        assert.ok(
          !detailRaw.includes(secret),
          `student evaluation API must not expose ${JSON.stringify(secret)}`,
        );
      }
      const evaluation = JSON.parse(detailRaw) as JsonEnvelope<{
        student: { id: string };
        grade: {
          assignmentId: string;
          status: string;
          marksVisible: boolean;
          totalPoints: number;
          finalScore: number | null;
          autoScore: number | null;
          feedback: string | null;
          history: Array<{
            type: string;
            score: number;
            previousScore?: number;
            reason?: string;
            adjustedBy?: string;
          }>;
        };
        questions: Array<{
          assignmentQuestionId: string;
          points: number;
          finalScore: number | null;
          attempts: number;
          acceptedAttempts: number;
        }>;
      }>;
      assert.equal(evaluation.data.student.id, smokeStudentId);
      assert.equal(evaluation.data.grade.assignmentId, smokeAssignmentId);
      assert.equal(evaluation.data.grade.status, "REVIEWED");
      assert.equal(evaluation.data.grade.marksVisible, true);
      assert.equal(evaluation.data.grade.finalScore, 19);
      assert.equal(evaluation.data.grade.autoScore, 20);
      assert.equal(evaluation.data.grade.feedback, smokeFinalizeFeedback);
      assert.ok(
        evaluation.data.grade.history.some(
          (entry) => entry.type === "AUTO" && entry.score === 20,
        ),
        "automatic grade should appear separately in history",
      );
      assert.ok(
        evaluation.data.grade.history.some(
          (entry) =>
            entry.type === "MANUAL" &&
            entry.previousScore === 20 &&
            entry.score === 18,
        ),
        "teacher manual adjustment should appear in history",
      );
      assert.ok(
        evaluation.data.grade.history.some(
          (entry) =>
            entry.type === "MANUAL" &&
            entry.previousScore === 18 &&
            entry.score === 19,
        ),
        "super admin override should appear in history",
      );
      for (const entry of evaluation.data.grade.history) {
        assert.equal(entry.reason, undefined);
        assert.equal(entry.adjustedBy, undefined);
      }
      assert.equal(evaluation.data.questions.length, 1);
      assert.equal(evaluation.data.questions[0]?.points, 20);
      assert.equal(evaluation.data.questions[0]?.finalScore, 20);
      assert.equal(evaluation.data.questions[0]?.attempts, 1);
      assert.equal(evaluation.data.questions[0]?.acceptedAttempts, 1);

      const draftGradeBody = await expectStatus(
        await studentClient.request(
          `/api/v1/student/grades/${smokeDraftAssignmentId}`,
        ),
        404,
        "GET draft assignment evaluation as student",
      );
      assert.equal(
        (JSON.parse(draftGradeBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );
      const unknownGradeBody = await expectStatus(
        await studentClient.request(`/api/v1/student/grades/${randomUUID()}`),
        404,
        "GET unknown assignment evaluation as student",
      );
      assert.equal(
        (JSON.parse(unknownGradeBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );

      const pageChecks: Array<[string, string[]]> = [
        [
          "/student/grades",
          ["My grades", smokeAssignmentTitle, "STU-2026-0001", "Finalized"],
        ],
        [
          `/student/grades/${smokeAssignmentId}`,
          [
            smokeAssignmentTitle,
            "Evaluation summary",
            "Grade history",
            "Question breakdown",
            smokeFinalizeFeedback,
          ],
        ],
      ];
      for (const [path, markers] of pageChecks) {
        const response = await studentClient.request(path);
        const body = await expectStatus(response, 200, `GET ${path}`);
        assert.match(
          response.headers.get("content-type") ?? "",
          /text\/html/i,
          `${path} should render HTML`,
        );
        for (const marker of markers) {
          assert.ok(
            body.includes(marker),
            `${path} should include ${JSON.stringify(marker)}`,
          );
        }
        for (const secret of sensitiveMarkers) {
          assert.ok(
            !body.includes(secret),
            `${path} must not expose ${JSON.stringify(secret)}`,
          );
        }
      }
    });

    await step("student submission endpoints enforce guards and queue availability", async () => {
      assert.ok(smokeAssignmentId, "smoke assignment id must exist");
      assert.ok(smokeProblemId, "smoke problem id must exist");

      const noOrigin = await studentClient.request("/api/v1/student/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          problemId: smokeProblemId,
          assignmentId: smokeAssignmentId,
          language: "PYTHON",
          sourceCode: "print('ok')",
        }),
      });
      const noOriginBody = await expectStatus(
        noOrigin,
        403,
        "POST student run without origin",
      );
      assert.equal(
        (JSON.parse(noOriginBody) as ErrorEnvelope).error.code,
        "CSRF_ORIGIN_MISSING",
      );

      const wrongType = await studentClient.request("/api/v1/student/run", {
        method: "POST",
        headers: { origin: baseUrl, "content-type": "text/plain" },
        body: JSON.stringify({
          problemId: smokeProblemId,
          assignmentId: smokeAssignmentId,
          language: "PYTHON",
          sourceCode: "print('ok')",
        }),
      });
      const wrongTypeBody = await expectStatus(
        wrongType,
        415,
        "POST student run with text/plain",
      );
      assert.equal(
        (JSON.parse(wrongTypeBody) as ErrorEnvelope).error.code,
        "UNSUPPORTED_MEDIA_TYPE",
      );

      const invalidLanguage = await studentClient.request("/api/v1/student/run", {
        method: "POST",
        headers: { origin: baseUrl, "content-type": "application/json" },
        body: JSON.stringify({
          problemId: smokeProblemId,
          assignmentId: smokeAssignmentId,
          language: "RUST",
          sourceCode: "fn main() {}",
        }),
      });
      const invalidLanguageBody = await expectStatus(
        invalidLanguage,
        422,
        "POST student run with unsupported language",
      );
      assert.equal(
        (JSON.parse(invalidLanguageBody) as ErrorEnvelope).error.code,
        "VALIDATION_ERROR",
      );

      const unknownProblem = await studentClient.request("/api/v1/student/run", {
        method: "POST",
        headers: { origin: baseUrl, "content-type": "application/json" },
        body: JSON.stringify({
          problemId: randomUUID(),
          assignmentId: smokeAssignmentId,
          language: "PYTHON",
          sourceCode: "print('ok')",
        }),
      });
      const unknownProblemBody = await expectStatus(
        unknownProblem,
        404,
        "POST student run for unknown problem",
      );
      assert.equal(
        (JSON.parse(unknownProblemBody) as ErrorEnvelope).error.code,
        "NOT_FOUND",
      );

      const runResponse = await studentClient.request("/api/v1/student/run", {
        method: "POST",
        headers: { origin: baseUrl, "content-type": "application/json" },
        body: JSON.stringify({
          problemId: smokeProblemId,
          assignmentId: smokeAssignmentId,
          language: "PYTHON",
          sourceCode: "print('smoke')",
          customInput: "smoke\n",
        }),
      });
      const runStatus = runResponse.status;
      const runRaw = await readBody(runResponse);
      if (runStatus === 503) {
        const payload = JSON.parse(runRaw) as ErrorEnvelope;
        assert.equal(payload.error.code, "SUBMISSION_QUEUE_UNAVAILABLE");
        console.log(
          "    (queue unavailable in this environment; verified 503 fallback)",
        );
        return;
      }
      assert.equal(
        runStatus,
        201,
        `POST student run: expected HTTP 201 or 503, received ${runStatus}. Body: ${runRaw.slice(0, 300)}`,
      );
      const created = (JSON.parse(runRaw) as JsonEnvelope<{
        id: string;
        status: string;
        isRunOnly: boolean;
      }>).data;
      assert.equal(created.status, "PENDING");
      assert.equal(created.isRunOnly, true);
    });

    if (process.env.SMOKE_LIVE_EXECUTION === "true") {
      await step("live Judge0 execution succeeds for every supported language", async () => {
        assert.ok(smokeAssignmentId, "smoke assignment id must exist");
        assert.ok(smokeProblemId, "smoke problem id must exist");

        const programs: Array<[string, string]> = [
          ["PYTHON", "print('ok')"],
          [
            "C",
            "#include <stdio.h>\nint main(void) { printf(\"ok\\n\"); return 0; }",
          ],
          [
            "CPP",
            "#include <iostream>\nint main() { std::cout << \"ok\\n\"; return 0; }",
          ],
          [
            "JAVA",
            "public class Main { public static void main(String[] args) { System.out.println(\"ok\"); } }",
          ],
          ["JAVASCRIPT", "console.log('ok');"],
        ];

        for (const [language, sourceCode] of programs) {
          const response = await studentClient.request("/api/v1/student/run", {
            method: "POST",
            headers: { origin: baseUrl, "content-type": "application/json" },
            body: JSON.stringify({
              problemId: smokeProblemId,
              assignmentId: smokeAssignmentId,
              language,
              sourceCode,
              customInput: "smoke\n",
            }),
          });
          const createdRaw = await expectStatus(
            response,
            201,
            `POST student run (${language})`,
          );
          const created = (JSON.parse(createdRaw) as JsonEnvelope<{ id: string }>).data;
          const deadline = Date.now() + 90_000;
          let finalStatus = "PENDING";
          let detailRaw = "";
          while (Date.now() < deadline) {
            detailRaw = await expectStatus(
              await studentClient.request(`/api/v1/student/submissions/${created.id}`),
              200,
              `GET student run ${created.id}`,
            );
            const detail = (JSON.parse(detailRaw) as JsonEnvelope<{
              status: string;
              isRunOnly: boolean;
              stdout: string | null;
            }>).data;
            finalStatus = detail.status;
            if (finalStatus !== "PENDING" && finalStatus !== "RUNNING") {
              assert.equal(finalStatus, "ACCEPTED", `${language} run should be accepted`);
              assert.equal(detail.isRunOnly, true);
              assert.equal(detail.stdout, "ok\n");
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 1_000));
          }
          assert.ok(
            finalStatus !== "PENDING" && finalStatus !== "RUNNING",
            `${language} run did not reach a terminal verdict in time`,
          );
          assert.ok(!detailRaw.includes(smokeHiddenInput.trim()));
          assert.ok(!detailRaw.includes(smokeHiddenOutput.trim()));
        }
      });
    }

    console.log("\nAdmin reset, forced password change, and session invalidation");
    await step("create throwaway student account", async () => {
      const user = await prisma.user.create({
        data: {
          name: "Smoke Test Student",
          email: throwawayEmail,
          passwordHash: originalPasswordHash,
          role: "STUDENT",
          status: "ACTIVE",
          mustChangePassword: false,
          sessionVersion: 0,
        },
      });
      throwawayUserId = user.id;
    });

    const userClient = new HttpClient(baseUrl, smokeIp);
    await step("throwaway student signs in with the original password", async () => {
      await loginOrThrow(userClient, throwawayEmail, ORIGINAL_PASSWORD, "throwaway login");
      const response = await userClient.request("/api/v1/me");
      const body = await expectStatus(response, 200, "GET /api/v1/me (throwaway)");
      const payload = JSON.parse(body) as JsonEnvelope<{
        id: string;
        mustChangePassword: boolean;
      }>;
      assert.equal(payload.data.id, throwawayUserId);
      assert.equal(payload.data.mustChangePassword, false);
    });

    let temporaryPassword = "";
    await step("admin issues a temporary password", async () => {
      assert.ok(throwawayUserId, "throwaway user id must exist");
      const response = await adminClient.request(
        "/api/v1/admin/users/reset-password",
        {
          method: "POST",
          headers: {
            origin: baseUrl,
            "content-type": "application/json",
          },
          body: JSON.stringify({ userId: throwawayUserId }),
        },
      );
      const body = await expectStatus(response, 200, "admin reset password");
      const payload = JSON.parse(body) as JsonEnvelope<{
        userId: string;
        email: string;
        mustChangePassword: boolean;
        temporaryPassword: string;
      }>;
      assert.equal(payload.data.userId, throwawayUserId);
      assert.equal(payload.data.email, throwawayEmail);
      assert.equal(payload.data.mustChangePassword, true);
      assert.ok(payload.data.temporaryPassword.length >= 12);
      temporaryPassword = payload.data.temporaryPassword;
    });

    await step("previous session and previous password are immediately invalidated", async () => {
      const me = await userClient.request("/api/v1/me");
      const meBody = await expectStatus(me, 401, "GET /api/v1/me with old session");
      assert.equal((JSON.parse(meBody) as ErrorEnvelope).error.code, "UNAUTHORIZED");

      const staleClient = new HttpClient(baseUrl, smokeIp);
      const oldPasswordLogin = await staleClient.login(throwawayEmail, ORIGINAL_PASSWORD);
      assert.equal(oldPasswordLogin, false, "old password must no longer work");
    });

    const tempClient = new HttpClient(baseUrl, smokeIp);
    await step("temporary password signs in with forced password change flag", async () => {
      await loginOrThrow(tempClient, throwawayEmail, temporaryPassword, "temp login");
      const me = await tempClient.request("/api/v1/me");
      const meBody = await expectStatus(me, 200, "GET /api/v1/me with temp session");
      const mePayload = JSON.parse(meBody) as JsonEnvelope<{
        mustChangePassword: boolean;
      }>;
      assert.equal(mePayload.data.mustChangePassword, true);

      await expectRedirect(
        await tempClient.request("/student/dashboard"),
        "/change-password",
        "GET /student/dashboard while password change required",
      );
      await expectStatus(
        await tempClient.request("/change-password"),
        200,
        "GET /change-password with temp session",
      );
    });

    await step("password change API enforces CSRF origin and JSON content type", async () => {
      const crossSite = await tempClient.request("/api/v1/me/password", {
        method: "POST",
        headers: {
          origin: "https://evil.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          currentPassword: temporaryPassword,
          newPassword: NEW_PASSWORD,
        }),
      });
      const crossSiteBody = await expectStatus(crossSite, 403, "cross-site password change");
      assert.equal(
        (JSON.parse(crossSiteBody) as ErrorEnvelope).error.code,
        "CSRF_ORIGIN_MISMATCH",
      );

      const wrongType = await tempClient.request("/api/v1/me/password", {
        method: "POST",
        headers: {
          origin: baseUrl,
          "content-type": "text/plain",
        },
        body: JSON.stringify({
          currentPassword: temporaryPassword,
          newPassword: NEW_PASSWORD,
        }),
      });
      const wrongTypeBody = await expectStatus(wrongType, 415, "non-JSON password change");
      assert.equal(
        (JSON.parse(wrongTypeBody) as ErrorEnvelope).error.code,
        "UNSUPPORTED_MEDIA_TYPE",
      );
    });

    await step("wrong current password is rejected without changing the password", async () => {
      const response = await tempClient.request("/api/v1/me/password", {
        method: "POST",
        headers: {
          origin: baseUrl,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          currentPassword: "Wrong#Password000",
          newPassword: NEW_PASSWORD,
        }),
      });
      const body = await expectStatus(response, 400, "wrong current password");
      assert.equal(
        (JSON.parse(body) as ErrorEnvelope).error.code,
        "CURRENT_PASSWORD_INCORRECT",
      );
    });

    await step("forced password change succeeds and invalidates the temporary session", async () => {
      const response = await tempClient.request("/api/v1/me/password", {
        method: "POST",
        headers: {
          origin: baseUrl,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          currentPassword: temporaryPassword,
          newPassword: NEW_PASSWORD,
        }),
      });
      const body = await expectStatus(response, 200, "change password");
      const payload = JSON.parse(body) as JsonEnvelope<{
        changed: boolean;
        requiresReauthentication: boolean;
      }>;
      assert.equal(payload.data.changed, true);
      assert.equal(payload.data.requiresReauthentication, true);

      const me = await tempClient.request("/api/v1/me");
      const meBody = await expectStatus(me, 401, "GET /api/v1/me with stale session");
      assert.equal((JSON.parse(meBody) as ErrorEnvelope).error.code, "UNAUTHORIZED");
    });

    await step("new password signs in and unlocks the student dashboard", async () => {
      const tempRetry = new HttpClient(baseUrl, smokeIp);
      assert.equal(
        await tempRetry.login(throwawayEmail, temporaryPassword),
        false,
        "temporary password must stop working after the change",
      );

      const finalClient = new HttpClient(baseUrl, smokeIp);
      await loginOrThrow(finalClient, throwawayEmail, NEW_PASSWORD, "new password login");
      const me = await finalClient.request("/api/v1/me");
      const meBody = await expectStatus(me, 200, "GET /api/v1/me after password change");
      const mePayload = JSON.parse(meBody) as JsonEnvelope<{
        mustChangePassword: boolean;
      }>;
      assert.equal(mePayload.data.mustChangePassword, false);

      await expectStatus(
        await finalClient.request("/student/dashboard"),
        200,
        "GET /student/dashboard after password change",
      );
    });
  } finally {
    await cleanupThrowawayUser(throwawayUserId, throwawayEmail);
    await cleanupSmokeTeaching(
      smokeAssignmentIds,
      smokeProblemIds,
      smokeAuditLogIds,
    );
    await cleanupSmokeDepartment(smokeDepartmentId);
    await cleanupSmokePhase6({
      weightsBackup: phase6WeightsBackup,
      leaderboardBackup: phase6LeaderboardBackup,
      notificationPrefix: smokeNotificationPrefix,
      baselineUnreadNotificationIds,
      auditLogIds: smokeAuditLogIds,
    });
    const rateLimitUserIds = [adminId, studentUserId, throwawayUserId].filter(
      (id): id is string => typeof id === "string",
    );
    await clearSmokeRateLimits(
      [adminEmail, TEACHER_EMAIL, STUDENT_EMAIL, throwawayEmail],
      smokeIp,
      rateLimitUserIds,
    );
    await closeSubmissionQueue();
    await prisma.$disconnect();
    await disconnectRedis();
  }

  console.log(`\nSmoke test passed (${passed} checks).`);
}

main().catch((error) => {
  console.error("\nSmoke test failed.");
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
