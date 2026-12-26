import { expect, test } from "@playwright/test";

test.describe("security headers, CSP, and request hardening", () => {
  test("documents receive unique nonce-based CSP, security headers, and nonced framework scripts", async ({
    request,
  }) => {
    const first = await request.get("/login");
    expect(first.status()).toBe(200);
    const firstHeaders = first.headers();
    const firstCsp = firstHeaders["content-security-policy"] ?? "";
    const nonceMatch = /'nonce-([A-Za-z0-9+/=]+)'/.exec(firstCsp);
    expect(nonceMatch?.[1], `CSP missing script nonce: ${firstCsp}`).toBeTruthy();
    expect(firstCsp).toContain("'strict-dynamic'");
    expect(firstCsp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(firstCsp).toContain("object-src 'none'");
    expect(firstCsp).toContain("frame-ancestors 'none'");
    expect(firstHeaders["x-content-type-options"]).toBe("nosniff");
    expect(firstHeaders["x-frame-options"]).toBe("DENY");
    expect(firstHeaders["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(firstHeaders["permissions-policy"]).toContain("camera=()");
    expect(firstHeaders["cross-origin-opener-policy"]).toBe("same-origin");
    expect(firstHeaders["cross-origin-resource-policy"]).toBe("same-origin");
    expect(firstHeaders["strict-transport-security"]).toContain("max-age=31536000");

    const html = await first.text();
    const scriptNonces = [
      ...html.matchAll(/<script[^>]*\bnonce="([^"]+)"/g),
    ].map((match) => match[1]);
    expect(scriptNonces.length).toBeGreaterThan(0);
    expect(scriptNonces.every((nonce) => nonce === nonceMatch![1])).toBe(true);
    expect(html).not.toContain("9080");

    const second = await request.get("/login");
    const secondCsp = second.headers()["content-security-policy"] ?? "";
    const secondNonce = /'nonce-([A-Za-z0-9+/=]+)'/.exec(secondCsp)?.[1];
    expect(secondNonce).toBeTruthy();
    expect(secondNonce).not.toBe(nonceMatch![1]);
  });

  test("API responses use a strict API CSP and never leak stack traces", async ({
    request,
  }) => {
    const health = await request.get("/api/v1/health");
    expect([200, 503]).toContain(health.status());
    expect(health.headers()["content-security-policy"]).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    expect(health.headers()["x-frame-options"]).toBe("DENY");
    expect(health.headers()["x-content-type-options"]).toBe("nosniff");

    const unauthorized = await request.get("/api/v1/student/dashboard");
    expect(unauthorized.status()).toBe(401);
    const unauthorizedBody = await unauthorized.json();
    expect(unauthorizedBody).toMatchObject({
      error: { code: "UNAUTHORIZED" },
    });
    expect(JSON.stringify(unauthorizedBody)).not.toMatch(
      /stack|prisma|postgres|password|secret/i,
    );
    expect(unauthorized.headers()["cache-control"]).toContain("no-store");
    expect(unauthorized.headers()["x-request-id"]).toBeTruthy();
  });

  test("mutating endpoints reject cross-origin and non-JSON requests", async ({
    browser,
  }) => {
    const { getE2eAccounts } = await import("./env");
    const accounts = getE2eAccounts();
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("College email").fill(accounts.studentEmail);
    await page.getByLabel("Password", { exact: true }).fill(accounts.demoEmailPassword);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((url) => url.pathname === "/student/dashboard", {
      timeout: 20_000,
    });

    const payload = JSON.stringify({
      problemId: "00000000-0000-4000-8000-000000000000",
      language: "PYTHON",
      sourceCode: "print(1)",
    });

    const crossOrigin = await page.request.post("/api/v1/student/run", {
      headers: {
        origin: "https://evil.example",
        "content-type": "application/json",
      },
      data: payload,
    });
    expect(crossOrigin.status()).toBe(403);
    expect((await crossOrigin.json()).error.code).toBe("CSRF_ORIGIN_MISMATCH");

    const missingOrigin = await page.request.post("/api/v1/student/run", {
      headers: { "content-type": "application/json" },
      data: payload,
    });
    expect(missingOrigin.status()).toBe(403);
    expect((await missingOrigin.json()).error.code).toBe("CSRF_ORIGIN_MISSING");

    const wrongContentType = await page.request.post("/api/v1/student/run", {
      headers: {
        origin: "http://127.0.0.1:3100",
        "content-type": "text/plain",
      },
      data: payload,
    });
    expect(wrongContentType.status()).toBe(415);
    expect((await wrongContentType.json()).error.code).toBe("UNSUPPORTED_MEDIA_TYPE");

    // Same-origin JSON reaches validation/authorization (422 for unknown problem).
    const sameOrigin = await page.request.post("/api/v1/student/run", {
      headers: {
        origin: "http://127.0.0.1:3100",
        "content-type": "application/json",
      },
      data: payload,
    });
    expect([404, 422]).toContain(sameOrigin.status());

    await context.close();
  });

  test("session cookies are HttpOnly and SameSite-scoped", async ({ browser }) => {
    const { getE2eAccounts } = await import("./env");
    const accounts = getE2eAccounts();
    const context = await browser.newContext();
    const page = await context.newPage();
    const response = await page.goto("/login");
    expect(response?.status()).toBe(200);

    await page.getByLabel("College email").fill(accounts.studentEmail);
    await page.getByLabel("Password", { exact: true }).fill(accounts.demoEmailPassword);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((url) => url.pathname === "/student/dashboard", {
      timeout: 20_000,
    });

    const cookies = await context.cookies();
    const sessionCookie = cookies.find((cookie) =>
      cookie.name.includes("session-token"),
    );
    expect(sessionCookie).toBeTruthy();
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.sameSite).toBe("Lax");
    expect(sessionCookie?.path).toBe("/");

    const csrfResponse = await page.request.get("/api/auth/csrf");
    expect(csrfResponse.status()).toBe(200);
    const csrfCookie = (await context.cookies()).find((cookie) =>
      cookie.name.includes("csrf-token"),
    );
    expect(csrfCookie?.httpOnly).toBe(true);
    expect(csrfCookie?.sameSite).toBe("Lax");

    await context.close();
  });
});
