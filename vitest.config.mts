import { defineConfig } from "vitest/config";

/**
 * Unit test configuration. These tests are pure and never connect to
 * PostgreSQL or Redis.
 */
export default defineConfig({
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    testTimeout: 15_000,
    hookTimeout: 15_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL:
        "postgresql://postgres:postgres@127.0.0.1:5432/college_code_hub_unit?schema=public",
      TEST_DATABASE_URL:
        "postgresql://postgres:postgres@127.0.0.1:5432/college_code_hub_unit_test?schema=public",
      REDIS_URL: "redis://127.0.0.1:6379",
      NEXTAUTH_URL: "http://localhost:3000",
      NEXTAUTH_SECRET: "unit-test-secret-value-that-is-at-least-32-characters",
      SESSION_MAX_AGE_SECONDS: "28800",
      LOG_LEVEL: "error",
    },
  },
});
