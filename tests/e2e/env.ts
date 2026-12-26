import { config as loadDotenv } from "dotenv";

loadDotenv({ quiet: true });

export const E2E_WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
export const E2E_MOCK_JUDGE0_PORT = Number(
  process.env.E2E_MOCK_JUDGE0_PORT ?? 3110,
);
export const E2E_WORKER_HEALTH_PORT = Number(
  process.env.E2E_WORKER_HEALTH_PORT ?? 3101,
);

const FALLBACK_SECRET =
  "E2eOnly-9vK3mQ7xR2tY8wL4pZ6cB1sF5jD0aE2uI7oP4qW9rX3yT6zV8nM1bC5dG0hJ2k";
const FALLBACK_JUDGE0_TOKEN =
  "E2eJudge0Only-7xR2tY8wK3mZ6cB1sF5jD0aE2uI7oP4qW9rX3yT6zV8nM1bC5dG0h";

export function getE2eDatabaseUrl(): string {
  const url =
    process.env.TEST_DATABASE_URL ??
    "postgresql://postgres:postgres@localhost:5432/college_code_hub_test?schema=public";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("TEST_DATABASE_URL must be a valid PostgreSQL URL.");
  }
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!/test/i.test(databaseName)) {
    throw new Error(
      `Refusing to run E2E tests against database "${databaseName}": the test database name must contain "test".`,
    );
  }
  return url;
}

export function getE2eRedisUrl(): string {
  const url =
    process.env.E2E_REDIS_URL ??
    process.env.REDIS_URL ??
    "redis://127.0.0.1:6379";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("E2E_REDIS_URL/REDIS_URL must be a valid Redis URL.");
  }
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname)) {
    throw new Error(
      "E2E tests flush Redis for isolation, so Redis must be a local test instance (localhost/127.0.0.1).",
    );
  }
  return url;
}

export function getE2eBaseUrl(): string {
  return `http://127.0.0.1:${E2E_WEB_PORT}`;
}

export function getE2eAccounts() {
  return {
    adminEmail:
      process.env.SEED_ADMIN_EMAIL ?? "admin@collegecodehub.local",
    adminPassword: process.env.SEED_ADMIN_PASSWORD ?? "",
    demoEmailPassword: process.env.SEED_DEMO_PASSWORD ?? "",
    teacherEmail: "teacher@collegecodehub.local",
    studentEmail: "student@collegecodehub.local",
  };
}

/** Environment shared by the production server, worker, mock Judge0, and setup. */
export function getE2eServerEnv(): Record<string, string> {
  const databaseUrl = getE2eDatabaseUrl();
  const redisUrl = getE2eRedisUrl();
  const baseUrl = getE2eBaseUrl();
  const accounts = getE2eAccounts();
  return {
    NODE_ENV: "production",
    DATABASE_URL: databaseUrl,
    TEST_DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    NEXTAUTH_URL: baseUrl,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET?.trim() || FALLBACK_SECRET,
    JUDGE0_URL: `http://127.0.0.1:${E2E_MOCK_JUDGE0_PORT}`,
    JUDGE0_AUTH_TOKEN:
      process.env.JUDGE0_AUTH_TOKEN?.trim() || FALLBACK_JUDGE0_TOKEN,
    JUDGE0_POLL_INTERVAL_MS: "100",
    JUDGE0_POLL_MAX_ATTEMPTS: "40",
    JUDGE0_REQUEST_TIMEOUT_MS: "5000",
    SUBMISSION_JOB_ATTEMPTS: "2",
    SUBMISSION_JOB_BACKOFF_MS: "100",
    SUBMISSION_ENQUEUE_TIMEOUT_MS: "5000",
    SUBMISSION_WORKER_CONCURRENCY: "4",
    SUBMISSION_SWEEP_INTERVAL_MS: "60000",
    LEADERBOARD_REBUILD_INTERVAL_MS: "3600000",
    NOTIFICATION_JOB_INTERVAL_MS: "3600000",
    WORKER_HEALTH_PORT: String(E2E_WORKER_HEALTH_PORT),
    // Production-build loopback verification flag (only honored for loopback URLs).
    ALLOW_INSECURE_LOCAL_HTTP: "true",
    LOG_LEVEL: "error",
    SEED_ADMIN_EMAIL: accounts.adminEmail,
    SEED_ADMIN_NAME: process.env.SEED_ADMIN_NAME ?? "E2E Administrator",
    SEED_ADMIN_PASSWORD: accounts.adminPassword,
    SEED_DEMO_PASSWORD: accounts.demoEmailPassword,
    NEXT_TELEMETRY_DISABLED: "1",
  };
}
