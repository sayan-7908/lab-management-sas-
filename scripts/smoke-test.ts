import "dotenv/config";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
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
): Promise<void> {
  if (assignmentIds.length === 0 && problemIds.length === 0) return;
  try {
    const [questions, testCases] = await Promise.all([
      prisma.assignmentQuestion.findMany({
        where: { assignmentId: { in: assignmentIds } },
        select: { id: true },
      }),
      prisma.testCase.findMany({
        where: { problemId: { in: problemIds } },
        select: { id: true },
      }),
    ]);
    const entityIds = [
      ...assignmentIds,
      ...problemIds,
      ...questions.map((question) => question.id),
      ...testCases.map((testCase) => testCase.id),
    ];
    if (entityIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { entityId: { in: entityIds } },
      });
    }
    if (problemIds.length > 0) {
      const submissions = await prisma.submission.findMany({
        where: { problemId: { in: problemIds } },
        select: { id: true },
      });
      const submissionIds = submissions.map((submission) => submission.id);
      await prisma.studentProgress.deleteMany({
        where: { problemId: { in: problemIds } },
      });
      if (submissionIds.length > 0) {
        await prisma.submissionResult.deleteMany({
          where: { submissionId: { in: submissionIds } },
        });
        await prisma.submission.deleteMany({
          where: { id: { in: submissionIds } },
        });
      }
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
  let smokeDraftAssignmentId: string | undefined;
  const smokeAssignmentIds: string[] = [];
  const smokeProblemIds: string[] = [];
  const smokeHiddenInput = `smoke-hidden-input-${smokeSuffix}\n`;
  const smokeHiddenOutput = `smoke-hidden-output-${smokeSuffix}\n`;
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
        submissions: { available: boolean };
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
      assert.equal(analytics.submissions.available, false);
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
        role: string;
        teacher: { teacherId: string } | null;
      }>;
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
    await cleanupSmokeTeaching(smokeAssignmentIds, smokeProblemIds);
    await cleanupSmokeDepartment(smokeDepartmentId);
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
