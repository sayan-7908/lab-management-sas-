import { expect, test } from "@playwright/test";
import {
  authFile,
  expectNoHorizontalOverflow,
} from "./support";

const VIEWPORTS = [
  { name: "tablet", width: 768, height: 1024 },
  { name: "laptop", width: 1366, height: 768 },
  { name: "desktop", width: 1920, height: 1080 },
] as const;

test.describe("responsive student QA (tablet, laptop, desktop)", () => {
  test.use({ storageState: authFile("student") });

  for (const viewport of VIEWPORTS) {
    test(`student dashboard and workspace fit ${viewport.name} (${viewport.width}x${viewport.height})`, async ({
      page,
    }) => {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.goto("/student/dashboard");
      await expect(
        page.getByRole("heading", { name: /Welcome back/i }),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);

      await page.goto("/student/assignments");
      await expectNoHorizontalOverflow(page);

      await page.goto("/student/problems/sum-of-digits");
      await expect(
        page.getByRole("heading", { name: "Sum of Digits" }),
      ).toBeVisible();

      if (viewport.width >= 1024) {
        await expect(page.locator(".monaco-editor").first()).toBeVisible({
          timeout: 30_000,
        });
        await expectNoHorizontalOverflow(page);

        // Desktop/laptop split pane separator is keyboard-operable.
        const separator = page.getByRole("separator", {
          name: "Resize problem and code panels",
        });
        await expect(separator).toBeVisible();
        const before = await separator.getAttribute("aria-valuenow");
        await separator.focus();
        await page.keyboard.press("ArrowRight");
        await expect(separator).not.toHaveAttribute("aria-valuenow", before ?? "");
      } else {
        // Tablet uses tabs; open the code panel before checking the editor.
        await expect(
          page.getByRole("tab", { name: "Problem", exact: true }),
        ).toBeVisible();
        await page.getByRole("tab", { name: "Code", exact: true }).click();
        await expect(page.locator(".monaco-editor").first()).toBeVisible({
          timeout: 30_000,
        });
        await expectNoHorizontalOverflow(page);
      }
    });
  }
});

test.describe("responsive staff shells", () => {
  test("admin and teacher shells fit laptop viewport without horizontal scrolling", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      storageState: authFile("admin"),
    });
    const page = await context.newPage();

    await page.goto("/admin/dashboard");
    await expect(
      page.getByRole("heading", { name: /Welcome back/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.goto("/admin/leaderboards");
    await expectNoHorizontalOverflow(page);

    const teacherContext = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      storageState: authFile("teacher"),
    });
    const teacherPage = await teacherContext.newPage();
    await teacherPage.goto("/teacher/grades");
    await expectNoHorizontalOverflow(teacherPage);
    await teacherPage.goto("/teacher/analytics");
    await expectNoHorizontalOverflow(teacherPage);

    await context.close();
    await teacherContext.close();
  });
});
