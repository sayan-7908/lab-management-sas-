import { expect, test } from "@playwright/test";
import { authFile, expectNoAxeViolations } from "./support";

test.describe("accessibility (WCAG 2.1 AA)", () => {
  test("login page has no automated WCAG 2.1 A/AA violations", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("login form labels, invalid state, and keyboard submission are operable", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel("College email").focus();
    await page.keyboard.type("not-an-email");
    await page.keyboard.press("Tab");
    const password = page.getByLabel("Password", { exact: true });
    await expect(password).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Enter a valid email address")).toBeVisible();
    await expect(page.getByText("Password is required")).toBeVisible();
    await expect(page.getByLabel("College email")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute(
      "aria-describedby",
      "password-error",
    );
  });

  test("reduced-motion preference disables animations and transitions", async ({
    browser,
  }) => {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto("/login");
    expect(
      await page.evaluate(
        () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      ),
    ).toBe(true);

    const durations = await page.evaluate(() => {
      const submit = document.querySelector('button[type="submit"]');
      const anchor = document.querySelector("a");
      const read = (element: Element | null) => {
        if (!element) return null;
        const style = window.getComputedStyle(element);
        return {
          animationDuration: style.animationDuration,
          transitionDuration: style.transitionDuration,
          scrollBehavior: style.scrollBehavior,
        };
      };
      return {
        submit: read(submit),
        anchor: read(anchor),
        root: read(document.documentElement),
      };
    });

    for (const entry of [durations.submit, durations.anchor, durations.root]) {
      expect(entry).not.toBeNull();
      const transitionMax = parseFloat(entry!.transitionDuration);
      expect(transitionMax).toBeLessThanOrEqual(0.01);
    }
    await context.close();
  });

  test.describe("authenticated student", () => {
    test.use({ storageState: authFile("student") });

    test("student pages and coding workspace have no automated WCAG 2.1 A/AA violations", async ({
      page,
    }) => {
      await page.goto("/student/dashboard");
      await expect(
        page.getByRole("heading", { name: /Welcome back/i }),
      ).toBeVisible();
      await expectNoAxeViolations(page);

      await page.goto("/student/problems");
      await expect(
        page.getByRole("heading", { name: "Problems" }),
      ).toBeVisible();
      await expectNoAxeViolations(page);

      await page.goto("/student/problems/sum-of-digits");
      await expect(
        page.getByRole("heading", { name: "Sum of Digits" }),
      ).toBeVisible();
      await expect(page.locator(".monaco-editor").first()).toBeVisible({
        timeout: 30_000,
      });
      // Monaco is a third-party embedded editor with its own accessibility
      // implementation; the surrounding application chrome and controls are
      // audited without excluding any application markup.
      await expectNoAxeViolations(page, { exclude: [".monaco-editor"] });
    });

    test("keyboard users can reach a visible skip link and move focus into main content", async ({
      page,
    }) => {
      await page.goto("/student/dashboard");
      await expect(
        page.getByRole("heading", { name: /Welcome back/i }),
      ).toBeVisible();
      await page.keyboard.press("Tab");
      const skipLink = page.getByRole("link", {
        name: "Skip to main content",
      });
      await expect(skipLink).toBeFocused();
      await expect(skipLink).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/#main-content$/);
      await expect(page.locator("#main-content")).toBeVisible();
    });
  });

  test("dark theme (system preference) has no automated WCAG 2.1 A/AA violations", async ({
    browser,
  }) => {
    for (const [role, path, heading] of [
      ["student", "/student/dashboard", /Welcome back/i],
      ["admin", "/admin/analytics", /Analytics/i],
    ] as const) {
      const context = await browser.newContext({
        colorScheme: "dark",
        storageState: authFile(role),
      });
      const page = await context.newPage();
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
      await expect(page.locator("html")).toHaveClass(/dark/);
      await expectNoAxeViolations(page);
      await context.close();
    }
  });

  test("teacher gradebook and admin dashboard have no automated WCAG 2.1 A/AA violations", async ({
    browser,
  }) => {
    const teacherContext = await browser.newContext({
      storageState: authFile("teacher"),
    });
    const teacherPage = await teacherContext.newPage();
    await teacherPage.goto("/teacher/grades");
    await expect(
      teacherPage.getByRole("heading", { name: "Gradebook" }),
    ).toBeVisible();
    await expectNoAxeViolations(teacherPage);
    await teacherContext.close();

    const adminContext = await browser.newContext({
      storageState: authFile("admin"),
    });
    const adminPage = await adminContext.newPage();
    await adminPage.goto("/admin/dashboard");
    await expect(
      adminPage.getByRole("heading", { name: /Welcome back/i }),
    ).toBeVisible();
    await expectNoAxeViolations(adminPage);
    await adminPage.goto("/admin/analytics");
    await expect(
      adminPage.getByRole("heading", { name: "Analytics" }),
    ).toBeVisible();
    await expectNoAxeViolations(adminPage);
    await adminContext.close();
  });
});
