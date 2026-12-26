import { expect, test } from "@playwright/test";
import { e2eAccounts, login, logout } from "./support";

const accounts = e2eAccounts();

test.describe("authentication and role-based access", () => {
  test("anonymous visitors are redirected from protected pages and receive 401 on private APIs", async ({
    page,
    request,
  }) => {
    for (const path of ["/student/dashboard", "/teacher/dashboard", "/admin/dashboard"]) {
      const response = await page.goto(path);
      expect(response?.status(), `anonymous ${path}`).toBe(200);
      await expect(page).toHaveURL(/\/login\?callbackUrl=/);
      await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    }

    const api = await request.get("/api/v1/student/dashboard");
    expect(api.status()).toBe(401);
    expect((await api.json()).error.code).toBe("UNAUTHORIZED");
    expect(api.headers()["cache-control"]).toContain("no-store");
    expect(api.headers()["content-type"]).toContain("application/json");
  });

  test("invalid credentials show a generic error without revealing account state", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel("College email").fill(accounts.student.email);
    await page.getByLabel("Password", { exact: true }).fill("Definitely-Wrong-Password-123!");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(
      page.getByText(
        "Incorrect email or password. Please check your details and try again.",
      ),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("student signs in, lands on the student workspace, and cannot open staff areas", async ({
    page,
  }) => {
    await login(page, accounts.student);
    await expect(page.getByRole("heading", { name: /Welcome back/i })).toBeVisible();

    await page.goto("/admin/dashboard");
    await expect(page).toHaveURL(/\/student\/dashboard$/);
    await page.goto("/teacher/dashboard");
    await expect(page).toHaveURL(/\/student\/dashboard$/);

    for (const path of [
      "/api/v1/admin/dashboard",
      "/api/v1/teacher/grades",
      "/api/v1/student/grades",
    ]) {
      const response = await page.request.get(path);
      if (path === "/api/v1/student/grades") {
        // Reaching the role-protected student API is allowed for a student.
        expect(response.status()).not.toBe(401);
      } else {
        expect(response.status(), path).toBe(403);
        expect((await response.json()).error.code).toBe("FORBIDDEN");
      }
    }

    await logout(page);
    await expect(page).toHaveURL(/\/login\?loggedOut=1$/);
    await page.goto("/student/dashboard");
    await expect(page).toHaveURL(/\/login\?callbackUrl=/);
  });

  test("teacher signs in and cannot access admin pages or admin APIs", async ({
    page,
  }) => {
    await login(page, accounts.teacher);
    await expect(page.getByRole("heading", { name: /Welcome back/i })).toBeVisible();

    await page.goto("/admin/dashboard");
    await expect(page).toHaveURL(/\/teacher\/dashboard$/);
    await page.goto("/student/dashboard");
    await expect(page).toHaveURL(/\/teacher\/dashboard$/);

    const adminApi = await page.request.get("/api/v1/admin/students");
    expect(adminApi.status()).toBe(403);
    expect((await adminApi.json()).error.code).toBe("FORBIDDEN");

    const studentApi = await page.request.get("/api/v1/student/dashboard");
    expect(studentApi.status()).toBe(403);
  });

  test("super admin signs in and cannot use teacher or student-only APIs", async ({
    page,
  }) => {
    await login(page, accounts.admin);
    await expect(page.getByRole("heading", { name: /Welcome back/i })).toBeVisible();

    await page.goto("/student/dashboard");
    await expect(page).toHaveURL(/\/admin\/dashboard$/);
    await page.goto("/teacher/grades");
    await expect(page).toHaveURL(/\/admin\/dashboard$/);

    const studentApi = await page.request.get("/api/v1/student/dashboard");
    expect(studentApi.status()).toBe(403);
    const teacherApi = await page.request.get("/api/v1/teacher/grades");
    expect(teacherApi.status()).toBe(403);
  });
});
