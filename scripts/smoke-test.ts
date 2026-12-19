import "dotenv/config";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { hashPassword } from "../src/server/auth/password";
import { disconnectRedis, getRedis } from "../src/server/cache/redis";
import { prisma } from "../src/server/db/prisma";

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
      ...userIds.flatMap((id) => [`rl:password-change:user:${id}`, `rl:admin-reset:user:${id}`]),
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
  const throwawayEmail = `smoke+${randomUUID().slice(0, 8)}@collegecodehub.local`;
  const originalPasswordHash = await hashPassword(ORIGINAL_PASSWORD);
  let throwawayUserId: string | undefined;
  let adminId: string | undefined;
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

    console.log("\nStudent role");
    const studentClient = new HttpClient(baseUrl, smokeIp);
    await step("student signs in, sees student pages, and is blocked from admin/teacher pages", async () => {
      await loginOrThrow(studentClient, STUDENT_EMAIL, demoPassword, "student login");

      const me = await studentClient.request("/api/v1/me");
      const meBody = await expectStatus(me, 200, "GET /api/v1/me (student)");
      const mePayload = JSON.parse(meBody) as JsonEnvelope<{
        role: string;
        student: { studentId: string } | null;
      }>;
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
    const rateLimitUserIds = [adminId, throwawayUserId].filter(
      (id): id is string => typeof id === "string",
    );
    await clearSmokeRateLimits(
      [adminEmail, TEACHER_EMAIL, STUDENT_EMAIL, throwawayEmail],
      smokeIp,
      rateLimitUserIds,
    );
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
