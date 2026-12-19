import { config as loadDotenv } from "dotenv";
import { defineConfig } from "vitest/config";

loadDotenv({ quiet: true });

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:5432/college_code_hub_test?schema=public";

/**
 * Integration test configuration. Tests run sequentially against the dedicated
 * test database (never the development database) and require PostgreSQL.
 * Redis is optional: the Redis rate-limit suite skips itself when unreachable.
 */
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["./tests/setup/global-setup.ts"],
    setupFiles: ["./tests/setup/integration.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: testDatabaseUrl,
      TEST_DATABASE_URL: testDatabaseUrl,
      REDIS_URL: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
      NEXTAUTH_URL: process.env.NEXTAUTH_URL ?? "http://localhost:3000",
      NEXTAUTH_SECRET:
        process.env.NEXTAUTH_SECRET ??
        "integration-test-secret-value-that-is-at-least-32-chars",
      SESSION_MAX_AGE_SECONDS: "28800",
      LOG_LEVEL: "error",
      SEED_ADMIN_EMAIL: "admin@test.collegecodehub.local",
      SEED_ADMIN_NAME: "Test Administrator",
      SEED_ADMIN_PASSWORD: "Admin#Password123",
      SEED_DEMO_PASSWORD: "Demo#Password123",
    },
  },
});
