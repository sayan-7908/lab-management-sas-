import path from "node:path";
import { expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { getE2eAccounts } from "./env";

export type E2eRole = "student" | "teacher" | "admin";

/** Storage state written by the setup project and reused by read-mostly specs. */
export function authFile(role: E2eRole): string {
  return path.join(process.cwd(), "tests", "e2e", ".auth", `${role}.json`);
}

export interface E2eAccount {
  email: string;
  password: string;
  home: string;
}

export function e2eAccounts(): {
  admin: E2eAccount;
  teacher: E2eAccount;
  student: E2eAccount;
} {
  const accounts = getE2eAccounts();
  if (!accounts.adminPassword || !accounts.demoEmailPassword) {
    throw new Error(
      "E2E seed passwords are missing. Set SEED_ADMIN_PASSWORD and SEED_DEMO_PASSWORD.",
    );
  }
  return {
    admin: {
      email: accounts.adminEmail,
      password: accounts.adminPassword,
      home: "/admin/dashboard",
    },
    teacher: {
      email: accounts.teacherEmail,
      password: accounts.demoEmailPassword,
      home: "/teacher/dashboard",
    },
    student: {
      email: accounts.studentEmail,
      password: accounts.demoEmailPassword,
      home: "/student/dashboard",
    },
  };
}

export async function login(
  page: Page,
  account: { email: string; password: string; home?: string },
): Promise<void> {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.getByLabel("College email").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", {
    timeout: 20_000,
  });
  if (account.home) {
    await page.waitForURL((url) => url.pathname === account.home, {
      timeout: 20_000,
    });
  }
  await page.waitForLoadState("networkidle");
}

export async function logout(page: Page): Promise<void> {
  await page.getByRole("button", { name: /open account menu/i }).click();
  await page.getByRole("menuitem", { name: /Sign out/i }).click();
  await page.waitForURL((url) => url.pathname === "/login", {
    timeout: 20_000,
  });
}

export async function expectNoAxeViolations(
  page: Page,
  options: { exclude?: string[] } = {},
): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags([
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
  ]);
  for (const selector of options.exclude ?? []) {
    builder = builder.exclude(selector);
  }
  const results = await builder.analyze();
  const violations = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.map((node) => ({
      target: node.target,
      summary: node.failureSummary,
    })),
  }));
  expect(
    violations,
    `Accessibility violations on ${page.url()}:\n${JSON.stringify(violations, null, 2)}`,
  ).toEqual([]);
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return {
      viewport: window.innerWidth,
      scrollWidth: Math.max(root.scrollWidth, document.body.scrollWidth),
    };
  });
  expect(
    overflow.scrollWidth,
    `Horizontal overflow at ${overflow.viewport}px viewport (scrollWidth=${overflow.scrollWidth}) on ${page.url()}`,
  ).toBeLessThanOrEqual(overflow.viewport + 1);
}
