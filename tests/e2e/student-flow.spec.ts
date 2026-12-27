import { expect, test, type Page } from "@playwright/test";
import { e2eAccounts, login } from "./support";

const accounts = e2eAccounts();

const SOLUTION = [
  "import sys",
  "data = sys.stdin.read().split()",
  "if data:",
  "    print(sum(int(ch) for ch in data[0]))",
  "",
].join("\n");

async function replaceEditorCode(page: Page, code: string): Promise<void> {
  const editor = page.locator(".monaco-editor").first();
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.locator(".view-lines").click({ position: { x: 120, y: 20 } });
  await page.keyboard.press("Control+A");
  await page.keyboard.insertText(code);
  // Let Monaco propagate the change to React state before submitting.
  await page.waitForTimeout(200);
}

test.describe.configure({ mode: "serial" });

test.describe("student to submission to grade acceptance flow", () => {
  test("student runs and submits a solution, teacher adjusts and finalizes, student sees final grade", async ({
    browser,
  }) => {
    const studentContext = await browser.newContext();
    const studentPage = await studentContext.newPage();

    await login(studentPage, accounts.student);
    await studentPage.goto("/student/assignments");
    await expect(
      studentPage.getByRole("heading", { name: "Assignments" }),
    ).toBeVisible();
    await studentPage
      .getByRole("link", { name: "Loops and Number Basics", exact: true })
      .click();
    await studentPage.waitForURL(/\/student\/assignments\/[0-9a-f-]+$/);
    const assignmentUrl = studentPage.url();
    await expect(
      studentPage.getByRole("heading", { name: "Loops and Number Basics" }),
    ).toBeVisible();

    await studentPage
      .getByRole("link", { name: "Open workspace", exact: true })
      .click();
    await studentPage.waitForURL(/\/student\/problems\/sum-of-digits\?assignmentId=/);
    await expect(
      studentPage.getByRole("heading", { name: "Sum of Digits" }),
    ).toBeVisible();
    await expect(
      studentPage.getByText("1 hidden test", { exact: true }),
    ).toBeVisible();
    await expect(studentPage.getByText("12345", { exact: true })).toBeVisible();
    await expect(studentPage.getByText("9080")).toHaveCount(0);

    await replaceEditorCode(studentPage, SOLUTION);

    // Run evaluates only visible samples and never affects progress.
    await studentPage.getByRole("button", { name: "Run", exact: true }).click();
    const results = studentPage.locator("#student-editor-panel");
    await expect(results.getByText("1 / 1")).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      results.getByText("Accepted", { exact: true }).first(),
    ).toBeVisible();
    // Submit evaluates visible and hidden tests through Redis/BullMQ/worker.
    await studentPage
      .getByRole("button", { name: "Submit", exact: true })
      .click();
    await expect(results.getByText("2 / 2")).toBeVisible({ timeout: 45_000 });
    await expect(
      results.getByText(
        "Hidden test input, expected output, and output details are not shown.",
      ),
    ).toBeVisible();
    await expect(results.getByText("Hidden test #2")).toBeVisible();

    // Student submission detail must never expose hidden test input/output.
    const submissionHref = await studentPage
      .getByRole("link", { name: "Open submission" })
      .getAttribute("href");
    expect(submissionHref).toBeTruthy();
    const submissionResponse = await studentPage.goto(submissionHref!);
    expect(submissionResponse?.status()).toBe(200);
    await expect(studentPage.getByText("Accepted").first()).toBeVisible();
    const submissionHtml = await studentPage.content();
    expect(submissionHtml).not.toContain("9080");
    expect(submissionHtml).not.toMatch(/expected[- ]output[^<]*17/i);

    const studentApi = await studentPage.request.get(
      `/api/v1/student/submissions/${submissionHref!.split("/").pop()}`,
    );
    expect(studentApi.status()).toBe(200);
    const studentApiJson = await studentApi.text();
    expect(studentApiJson).not.toContain("9080");
    expect(studentApiJson).not.toContain("hidden-out");
    expect(studentApiJson).toContain("ACCEPTED");

    // Teacher reviews the automatic grade, adjusts marks, adds feedback, and finalizes.
    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();
    await login(teacherPage, accounts.teacher);
    await teacherPage.goto("/teacher/grades");
    await expect(
      teacherPage.getByRole("heading", { name: "Gradebook" }),
    ).toBeVisible();
    await expect(teacherPage.getByText("Aarav Mehta").first()).toBeVisible();
    await teacherPage.getByRole("link", { name: "Open grade" }).click();
    await teacherPage.waitForURL(/\/teacher\/grades\/[0-9a-f-]+\?assignmentId=/);
    await expect(teacherPage.getByText("20 / 20").first()).toBeVisible();

    await teacherPage
      .getByLabel("Assignment feedback")
      .fill("Excellent digit-sum solution and clean submission.");
    await teacherPage.getByRole("button", { name: "Save feedback" }).click();
    await expect(teacherPage.getByText("Feedback saved.")).toBeVisible();
    await expect(teacherPage.getByText("Feedback saved.")).toBeHidden({
      timeout: 15_000,
    });

    await teacherPage.getByLabel(/New marks/).fill("18");
    await teacherPage
      .getByPlaceholder("Explain the manual mark change (minimum 5 characters).")
      .fill("Partial credit adjustment for manual review exercise.");
    await teacherPage
      .getByRole("button", { name: "Save marks adjustment" })
      .click();
    await expect(
      teacherPage.getByText("Marks adjusted and recorded in the audit log."),
    ).toBeVisible();
    await expect(teacherPage.getByText("18 / 20").first()).toBeVisible({
      timeout: 20_000,
    });

    await teacherPage
      .getByRole("button", { name: "Finalize grade", exact: true })
      .click();
    await teacherPage.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(teacherPage.getByText("Grade finalized.")).toBeVisible();
    await expect(teacherPage.getByText("Reviewed").first()).toBeVisible({
      timeout: 20_000,
    });

    // Student sees the finalized score, feedback, and adjustment history only after finalization.
    await studentPage.goto(assignmentUrl);
    await expect(studentPage.getByText("18 / 20").first()).toBeVisible();
    await expect(
      studentPage.getByText("Excellent digit-sum solution and clean submission."),
    ).toBeVisible();
    await expect(studentPage.getByText("Open full evaluation")).toBeVisible();
    await studentPage.getByRole("link", { name: "Open full evaluation" }).click();
    await studentPage.waitForURL(/\/student\/grades\/[0-9a-f-]+$/);
    await expect(studentPage.getByText("18 / 20 (90%)").first()).toBeVisible();
    await expect(
      studentPage.getByText("Includes manual marks adjustment").first(),
    ).toBeVisible();
    await expect(
      studentPage.getByText("Excellent digit-sum solution and clean submission."),
    ).toBeVisible();
    const gradeHtml = await studentPage.content();
    expect(gradeHtml).not.toContain("9080");
    expect(gradeHtml).not.toContain("Partial credit adjustment for manual review exercise.");

    await studentContext.close();
    await teacherContext.close();
  });
});
