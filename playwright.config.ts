import { defineConfig, devices } from "@playwright/test";
import {
  E2E_MOCK_JUDGE0_PORT,
  E2E_WEB_PORT,
  E2E_WORKER_HEALTH_PORT,
  getE2eBaseUrl,
  getE2eServerEnv,
} from "./tests/e2e/env";

const serverEnv = getE2eServerEnv();
const baseURL = getE2eBaseUrl();

/** Playwright's webServer env must contain only string values. */
function stringEnv(extra: Record<string, string | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...process.env, ...extra })) {
    if (typeof value === "string") result[key] = value;
  }
  return result;
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  outputDir: "test-results",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: "setup",
      testMatch: /auth\.setup\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium",
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"] },
      testIgnore: [/\.mobile\.spec\.ts/, /auth\.setup\.ts/],
    },
    {
      name: "chromium-mobile",
      dependencies: ["setup"],
      use: { ...devices["Pixel 7"] },
      testMatch: /\.mobile\.spec\.ts/,
    },
  ],
  webServer: [
    {
      command: "node node_modules/tsx/dist/cli.mjs scripts/mock-judge0.ts",
      url: `http://127.0.0.1:${E2E_MOCK_JUDGE0_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: stringEnv({
        NODE_ENV: "test",
        MOCK_JUDGE0_PORT: String(E2E_MOCK_JUDGE0_PORT),
        JUDGE0_AUTH_TOKEN: serverEnv.JUDGE0_AUTH_TOKEN!,
      }),
    },
    {
      command: "node node_modules/tsx/dist/cli.mjs src/worker/index.ts",
      url: `http://127.0.0.1:${E2E_WORKER_HEALTH_PORT}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: stringEnv(serverEnv),
    },
    {
      command: `npm run start -- -H 127.0.0.1 -p ${E2E_WEB_PORT}`,
      url: `${baseURL}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: stringEnv(serverEnv),
    },
  ],
});
