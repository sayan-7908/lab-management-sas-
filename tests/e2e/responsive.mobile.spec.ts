import { expect, test } from "@playwright/test";
import {
  authFile,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
} from "./support";

test.describe("mobile responsive QA (Pixel 7)", () => {
  test.use({ storageState: authFile("student") });

  test("mobile navigation sheet, dashboard, and workspace tabs are accessible", async ({
    page,
  }) => {
    await page.goto("/student/dashboard");
    await expect(
      page.getByRole("heading", { name: /Welcome back/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const menuButton = page.getByRole("button", {
      name: "Open navigation menu",
    });
    await expect(menuButton).toBeVisible();
    await menuButton.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("link", { name: "Assignments" }),
    ).toBeVisible();
    await dialog.getByRole("link", { name: "Assignments" }).click();
    await page.waitForURL(/\/student\/assignments$/);
    await expect(
      page.getByRole("heading", { name: "Assignments" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page
      .getByRole("link", { name: "Loops and Number Basics", exact: true })
      .click();
    await page.getByRole("link", { name: "Open workspace", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Sum of Digits" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await page.getByRole("tab", { name: "Code", exact: true }).click();
    await expect(page.locator(".monaco-editor").first()).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole("tab", { name: "Results", exact: true }).click();
    await expect(
      page.getByText("No execution results yet.", { exact: false }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);

    await expectNoAxeViolations(page, { exclude: [".monaco-editor"] });
  });

  test("mobile login remains usable with on-screen keyboard sized viewport", async ({
    browser,
  }) => {
    // Fresh anonymous context (do not inherit the student storage state).
    const context = await browser.newContext({
      viewport: { width: 393, height: 659 },
      storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();
    await page.goto("/login");
    await expect(
      page.getByRole("heading", { name: "Welcome back" }),
    ).toBeVisible();
    await page.getByLabel("College email").fill("nobody@collegecodehub.local");
    await page.getByLabel("Password", { exact: true }).fill("Wrong-Password-123!");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(
      page.getByText(
        "Incorrect email or password. Please check your details and try again.",
      ),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await context.close();
  });
});
