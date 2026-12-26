/**
 * Dashboard/API load test for Phase 7.
 *
 * Logs in as the seeded admin, teacher, and student accounts and issues a
 * weighted mix of read-only dashboard/analytics/leaderboard/notification API
 * requests against a running production server. Reports throughput, latency
 * percentiles, and error counts. Never prints credentials or cookies.
 *
 * Usage:
 *   LOAD_BASE_URL=http://localhost:3000 \
 *   LOAD_CONCURRENCY=8 LOAD_DURATION_SECONDS=15 \
 *   npm run perf:load
 *
 * Requires the seeded database (SEED_ADMIN_EMAIL/SEED_ADMIN_PASSWORD and
 * SEED_DEMO_PASSWORD) and a running server (`npm run start`).
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const baseUrl = (
  process.env.LOAD_BASE_URL ??
  process.env.SMOKE_BASE_URL ??
  process.env.NEXTAUTH_URL ??
  "http://localhost:3000"
).replace(/\/+$/, "");

const concurrency = positiveInt("LOAD_CONCURRENCY", 8, 1, 200);
const durationSeconds = positiveInt("LOAD_DURATION_SECONDS", 15, 1, 600);
const warmupSeconds = positiveInt("LOAD_WARMUP_SECONDS", 2, 0, 60);
const maxErrorRate = Number(process.env.LOAD_MAX_ERROR_RATE ?? "0");
const jsonOut = process.env.LOAD_JSON_OUT?.trim();

function positiveInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}.`);
  }
  return parsed;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}.`);
  }
  return value;
}

const adminEmail = requireEnv("SEED_ADMIN_EMAIL");
const adminPassword = requireEnv("SEED_ADMIN_PASSWORD");
const demoPassword = requireEnv("SEED_DEMO_PASSWORD");
const teacherEmail = process.env.LOAD_TEACHER_EMAIL ?? "teacher@collegecodehub.local";
const studentEmail = process.env.LOAD_STUDENT_EMAIL ?? "student@collegecodehub.local";

type Role = "admin" | "teacher" | "student";

function randomIp(): string {
  const octet = () => 1 + Math.floor(Math.random() * 254);
  return `10.${octet()}.${octet()}.${octet()}`;
}

function getSetCookies(headers: Headers): string[] {
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

class SessionClient {
  private readonly cookies = new Map<string, string>();
  private readonly ip = randomIp();

  constructor(private readonly role: Role) {}

  private capture(response: Response): void {
    for (const raw of getSetCookies(response.headers)) {
      const pair = raw.split(";", 1)[0] ?? "";
      const separator = pair.indexOf("=");
      if (separator <= 0) continue;
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      if (!value || /max-age=0/i.test(raw)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("x-real-ip", this.ip);
    if (!headers.has("user-agent")) {
      headers.set("user-agent", "CollegeCodeHubLoadTest/1.0");
    }
    const cookie = [...this.cookies.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
    if (cookie) headers.set("cookie", cookie);
    const response = await fetch(new URL(path, baseUrl), {
      ...init,
      headers,
      redirect: init.redirect ?? "manual",
    });
    this.capture(response);
    return response;
  }

  async login(email: string, password: string): Promise<void> {
    const csrfResponse = await this.request("/api/auth/csrf");
    if (csrfResponse.status !== 200) {
      throw new Error(`${this.role} login: /api/auth/csrf returned ${csrfResponse.status}`);
    }
    const csrfPayload = (await csrfResponse.json()) as { csrfToken?: string };
    if (!csrfPayload.csrfToken) throw new Error(`${this.role} login: missing CSRF token`);

    const form = new URLSearchParams({
      csrfToken: csrfPayload.csrfToken,
      email,
      password,
      callbackUrl: `${baseUrl}/`,
      json: "true",
    });
    const response = await this.request("/api/auth/callback/credentials", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const payload = (await response.json()) as { url?: string };
    if (response.status >= 400 || (payload.url ?? "").includes("error=")) {
      throw new Error(`${this.role} login failed (HTTP ${response.status})`);
    }
    const sessionResponse = await this.request("/api/auth/session");
    const session = (await sessionResponse.json()) as { user?: { email?: string } };
    if (session.user?.email?.toLowerCase() !== email.toLowerCase()) {
      throw new Error(`${this.role} login did not establish a session`);
    }
  }
}

interface Target {
  role: Role;
  path: string;
}

const targets: Target[] = [
  { role: "student", path: "/api/v1/student/dashboard" },
  { role: "student", path: "/api/v1/student/dashboard" },
  { role: "student", path: "/api/v1/student/dashboard" },
  { role: "student", path: "/api/v1/student/dashboard" },
  { role: "student", path: "/api/v1/student/submissions?page=1" },
  { role: "student", path: "/api/v1/student/submissions?page=1" },
  { role: "student", path: "/api/v1/student/leaderboard" },
  { role: "student", path: "/api/v1/student/leaderboard" },
  { role: "student", path: "/api/v1/student/problems?page=1" },
  { role: "student", path: "/api/v1/notifications/unread-count" },
  { role: "teacher", path: "/api/v1/teacher/analytics" },
  { role: "teacher", path: "/api/v1/teacher/analytics" },
  { role: "teacher", path: "/api/v1/teacher/analytics" },
  { role: "teacher", path: "/api/v1/teacher/submissions?page=1" },
  { role: "teacher", path: "/api/v1/teacher/submissions?page=1" },
  { role: "teacher", path: "/api/v1/teacher/submissions?page=1" },
  { role: "teacher", path: "/api/v1/teacher/leaderboard" },
  { role: "teacher", path: "/api/v1/teacher/leaderboard" },
  { role: "teacher", path: "/api/v1/notifications/unread-count" },
  { role: "admin", path: "/api/v1/admin/analytics" },
  { role: "admin", path: "/api/v1/admin/analytics" },
  { role: "admin", path: "/api/v1/admin/analytics" },
  { role: "admin", path: "/api/v1/admin/leaderboards" },
  { role: "admin", path: "/api/v1/admin/leaderboards" },
  { role: "admin", path: "/api/v1/admin/audit-logs?page=1" },
  { role: "admin", path: "/api/v1/notifications/unread-count" },
];

interface Sample {
  target: Target;
  status: number;
  latencyMs: number;
  error?: string;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

function summarize(samples: Sample[]) {
  const latencies = samples.map((sample) => sample.latencyMs).sort((a, b) => a - b);
  const total = samples.length;
  const errors = samples.filter((sample) => sample.status < 200 || sample.status >= 300);
  const sum = latencies.reduce((acc, value) => acc + value, 0);
  return {
    requests: total,
    successes: total - errors.length,
    errors: errors.length,
    errorRate: total === 0 ? 0 : errors.length / total,
    rps: 0,
    latencyMs: {
      min: latencies[0] ?? 0,
      mean: total === 0 ? 0 : sum / total,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      max: latencies[latencies.length - 1] ?? 0,
    },
  };
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

async function main(): Promise<void> {
  console.log(`Load test target: ${baseUrl} (concurrency=${concurrency}, warmup=${warmupSeconds}s, duration=${durationSeconds}s)`);

  const clients: Record<Role, SessionClient> = {
    admin: new SessionClient("admin"),
    teacher: new SessionClient("teacher"),
    student: new SessionClient("student"),
  };
  await Promise.all([
    clients.admin.login(adminEmail, adminPassword),
    clients.teacher.login(teacherEmail, demoPassword),
    clients.student.login(studentEmail, demoPassword),
  ]);
  console.log("Authenticated admin, teacher, and student sessions.");

  // Warmup: exercise every endpoint once per role before measuring.
  for (const target of targets) {
    const response = await clients[target.role].request(target.path);
    await response.arrayBuffer();
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Warmup request failed: ${target.role} ${target.path} -> HTTP ${response.status}`);
    }
  }
  if (warmupSeconds > 0) {
    const warmupEnd = Date.now() + warmupSeconds * 1000;
    let warmupIndex = 0;
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (Date.now() < warmupEnd) {
          const target = targets[warmupIndex++ % targets.length]!;
          const response = await clients[target.role].request(target.path);
          await response.arrayBuffer();
        }
      }),
    );
  }

  const samples: Sample[] = [];
  const start = Date.now();
  const end = start + durationSeconds * 1000;
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (Date.now() < end) {
        const target = targets[nextIndex++ % targets.length]!;
        const started = performance.now();
        let status = 0;
        let error: string | undefined;
        try {
          const response = await clients[target.role].request(target.path);
          status = response.status;
          const body = await response.text();
          if (status < 200 || status >= 300) {
            error = `HTTP ${status}: ${body.slice(0, 160)}`;
          }
        } catch (caught) {
          error = caught instanceof Error ? caught.message : "request failed";
        }
        samples.push({
          target,
          status,
          latencyMs: performance.now() - started,
          error,
        });
      }
    }),
  );

  const elapsedSeconds = (Date.now() - start) / 1000;
  const summary = summarize(samples);
  summary.rps = round(summary.requests / elapsedSeconds, 2);

  const byEndpoint = new Map<string, Sample[]>();
  for (const sample of samples) {
    const key = `${sample.target.role} ${sample.target.path}`;
    const list = byEndpoint.get(key) ?? [];
    list.push(sample);
    byEndpoint.set(key, list);
  }

  const endpointSummaries = [...byEndpoint.entries()]
    .map(([endpoint, endpointSamples]) => {
      const stats = summarize(endpointSamples);
      return {
        endpoint,
        requests: stats.requests,
        errors: stats.errors,
        rps: round(stats.requests / elapsedSeconds, 2),
        p50Ms: round(stats.latencyMs.p50, 2),
        p95Ms: round(stats.latencyMs.p95, 2),
        p99Ms: round(stats.latencyMs.p99, 2),
        maxMs: round(stats.latencyMs.max, 2),
      };
    })
    .sort((a, b) => b.requests - a.requests);

  console.log("\nLoad test summary:");
  console.log(
    `  requests=${summary.requests} successes=${summary.successes} errors=${summary.errors} errorRate=${(summary.errorRate * 100).toFixed(2)}% rps=${summary.rps}`,
  );
  console.log(
    `  latency ms: min=${round(summary.latencyMs.min)} mean=${round(summary.latencyMs.mean)} p50=${round(summary.latencyMs.p50)} p95=${round(summary.latencyMs.p95)} p99=${round(summary.latencyMs.p99)} max=${round(summary.latencyMs.max)}`,
  );
  console.log("\nPer-endpoint:");
  for (const endpoint of endpointSummaries) {
    console.log(
      `  ${endpoint.endpoint.padEnd(58)} n=${String(endpoint.requests).padStart(5)} err=${endpoint.errors} rps=${String(endpoint.rps).padStart(6)} p50=${endpoint.p50Ms}ms p95=${endpoint.p95Ms}ms p99=${endpoint.p99Ms}ms`,
    );
  }

  const failures = samples.filter((sample) => sample.error).slice(0, 10);
  if (failures.length > 0) {
    console.log("\nSample errors:");
    for (const failure of failures) {
      console.log(`  ${failure.target.role} ${failure.target.path}: ${failure.error}`);
    }
  }

  if (jsonOut) {
    const target = resolve(jsonOut);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          baseUrl,
          concurrency,
          durationSeconds,
          elapsedSeconds: round(elapsedSeconds, 2),
          summary: {
            ...summary,
            errorRate: round(summary.errorRate, 6),
            latencyMs: Object.fromEntries(
              Object.entries(summary.latencyMs).map(([key, value]) => [key, round(value)]),
            ),
          },
          endpoints: endpointSummaries,
        },
        null,
        2,
      ),
    );
    console.log(`\nWrote JSON results to ${target}`);
  }

  if (summary.errorRate > maxErrorRate) {
    console.error(
      `\nLoad test failed: error rate ${(summary.errorRate * 100).toFixed(2)}% exceeds allowed ${(maxErrorRate * 100).toFixed(2)}%.`,
    );
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
