import { expect, test } from "@playwright/test";
import { e2eAccounts, login } from "./support";

const accounts = e2eAccounts();

test.describe("teacher multi-lab assignment and switcher", () => {
  test("admin assigns one teacher to a second lab and the teacher switches between labs", async ({
    browser,
  }) => {
    // Super admin assigns the demo teacher to the draft networking lab while
    // keeping their existing Programming Lab I assignment active.
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    await login(adminPage, accounts.admin);
    await adminPage.goto("/admin/labs?q=LAB-NET-1");
    await expect(
      adminPage.getByRole("heading", { name: "Labs" }),
    ).toBeVisible();
    await adminPage
      .getByRole("link", { name: "Networking Lab", exact: true })
      .click();
    await adminPage.waitForURL(/\/admin\/labs\/[0-9a-f-]+$/);
    await expect(
      adminPage.getByRole("heading", { name: "Networking Lab" }),
    ).toBeVisible();

    const teacherSelect = adminPage.locator("#lab-teacher-select");
    const teacherOption = teacherSelect
      .locator("option")
      .filter({ hasText: "Dr. Ananya Sharma" });
    await expect(teacherOption).toHaveCount(1);
    await expect(teacherOption).toContainText("Assigned labs: LAB-PROG-1");
    const teacherOptionValue =
      (await teacherOption.getAttribute("value")) ?? "";
    await teacherSelect.selectOption(teacherOptionValue);
    await adminPage.getByLabel("Reason").fill("Multi-lab verification");
    await adminPage
      .getByRole("button", { name: "Assign teacher", exact: true })
      .click();
    await expect(adminPage.getByText("Teacher assigned.")).toBeVisible();
    await expect(
      adminPage.getByRole("link", { name: /Dr\. Ananya Sharma \(TCH-0001\)/ }),
    ).toBeVisible();
    await adminContext.close();

    // The teacher now sees both assigned labs in the workspace switcher.
    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();
    await login(teacherPage, accounts.teacher);
    await expect(teacherPage).toHaveURL(/\/teacher\/dashboard$/);
    const visibleLabSwitcher = () =>
      teacherPage.getByLabel("Active lab").filter({ visible: true });
    const labSwitcher = visibleLabSwitcher();
    await expect(labSwitcher).toBeVisible();
    await expect(labSwitcher.locator("option")).toHaveCount(2);
    await expect(
      labSwitcher.locator("option", { hasText: "LAB-PROG-1 — Programming Lab I" }),
    ).toHaveCount(1);
    await expect(
      labSwitcher.locator("option", { hasText: "LAB-NET-1 — Networking Lab" }),
    ).toHaveCount(1);

    // The newest assignment is selected by default.
    await expect(labSwitcher).toHaveValue(
      await labSwitcher.locator("option", { hasText: "LAB-NET-1" }).getAttribute("value") ?? "",
    );

    // Switch to the original lab, verify the page and cookie-backed selection.
    await labSwitcher.selectOption({
      label: "LAB-PROG-1 — Programming Lab I",
    });
    await expect(teacherPage.getByText("Active lab switched.")).toBeVisible();
    const programmingLabOptionValue =
      (await labSwitcher
        .locator("option", { hasText: "LAB-PROG-1" })
        .getAttribute("value")) ?? "";
    await expect(labSwitcher).toHaveValue(programmingLabOptionValue);
    const teacherMain = teacherPage.locator("#main-content");
    await expect(
      teacherMain.getByText("Programming Lab I").first(),
    ).toBeVisible();
    await expect(
      teacherMain.getByText("A-204", { exact: true }),
    ).toBeVisible();

    // The selection survives navigation and a full reload.
    await teacherPage.reload();
    await expect(visibleLabSwitcher()).toHaveValue(programmingLabOptionValue);
    await teacherPage.goto("/teacher/lab");
    await expect(teacherPage.getByRole("heading", { name: "My Lab" })).toBeVisible();
    await expect(
      teacherPage.getByText(
        /Lab details, roster, batches, and schedule for Programming Lab I\./,
      ),
    ).toBeVisible();
    await expect(visibleLabSwitcher()).toHaveValue(programmingLabOptionValue);

    // Switching back to the networking lab updates scoped lab details too.
    await visibleLabSwitcher().selectOption({
      label: "LAB-NET-1 — Networking Lab",
    });
    await expect(teacherPage.getByText("Active lab switched.")).toBeVisible();
    await expect(
      teacherPage.getByText(
        /Lab details, roster, batches, and schedule for Networking Lab\./,
      ),
    ).toBeVisible();

    await teacherContext.close();
  });
});
