import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validateEnv } from "@/env";
import { usesSecureCookies } from "@/server/auth/auth-options";
import {
  API_CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  buildContentSecurityPolicy,
} from "@/lib/security/headers";

const STRONG_SECRET =
  "Hq7vN2pL9xR4tY8wK3mZ6cB1sF5jD0aE2uI7oP4qW9rX3yT6zV8nM1bC5dG0hJ2k";

function productionEnv(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    NODE_ENV: "production",
    DATABASE_URL:
      "postgresql://app_user:StrongDbPassword-2026!xyz@postgres:5432/college_code_hub?schema=public",
    REDIS_URL: "redis://redis:6379",
    NEXTAUTH_URL: "https://codehub.example.edu",
    NEXTAUTH_SECRET: STRONG_SECRET,
    JUDGE0_AUTH_TOKEN: "j0-token-Hq7vN2pL9xR4tY8wK3mZ6cB1sF5jD0aE",
    ...overrides,
  };
}

function collectFiles(dir: string, extension: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectFiles(full, extension));
    } else if (full.endsWith(extension)) {
      results.push(full);
    }
  }
  return results;
}

describe("Content Security Policy and security headers", () => {
  it("builds a nonce-based strict script policy and blocks framing/plugins", () => {
    const nonce = "abc123nonce==";
    const csp = buildContentSecurityPolicy({ nonce });
    expect(csp).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`);
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("worker-src 'self' blob:");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).not.toContain("upgrade-insecure-requests");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
  });

  it("adds development-only and HTTPS-only directives", () => {
    const devCsp = buildContentSecurityPolicy({
      nonce: "n",
      development: true,
    });
    expect(devCsp).toContain("'unsafe-eval'");
    expect(devCsp).toContain("connect-src 'self' ws: wss:");

    const httpsCsp = buildContentSecurityPolicy({
      nonce: "n",
      upgradeInsecureRequests: true,
    });
    expect(httpsCsp).toContain("upgrade-insecure-requests");
  });

  it("uses a restrictive CSP for API responses", () => {
    expect(API_CONTENT_SECURITY_POLICY).toBe(
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
  });

  it("defines the required static security headers", () => {
    expect(SECURITY_HEADERS).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Strict-Transport-Security": expect.stringContaining("max-age=31536000"),
      "Permissions-Policy": expect.stringContaining("camera=()"),
    });
    expect(SECURITY_HEADERS["Permissions-Policy"]).not.toContain("camera=*");
  });
});

describe("production environment validation", () => {
  it("accepts a hardened production configuration", () => {
    const result = validateEnv(productionEnv());
    expect(result.success).toBe(true);
  });

  it("rejects HTTP public URLs in production", () => {
    const result = validateEnv(
      productionEnv({ NEXTAUTH_URL: "http://codehub.example.edu" }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path.join("."))).toContain(
        "NEXTAUTH_URL",
      );
    }
  });

  it("rejects localhost HTTP in production unless the explicit local flag is set", () => {
    const rejected = validateEnv(
      productionEnv({ NEXTAUTH_URL: "http://localhost:3000" }),
    );
    expect(rejected.success).toBe(false);

    const allowed = validateEnv(
      productionEnv({
        NEXTAUTH_URL: "http://localhost:3000",
        ALLOW_INSECURE_LOCAL_HTTP: "true",
        DATABASE_URL:
          "postgresql://postgres:postgres@127.0.0.1:5433/college_code_hub_test?schema=public",
        NEXTAUTH_SECRET:
          "unit-test-only-secret-value-that-is-at-least-32-characters",
      }),
    );
    expect(allowed.success).toBe(true);
  });

  it("does not allow the local HTTP flag for non-loopback hosts", () => {
    const result = validateEnv(
      productionEnv({
        NEXTAUTH_URL: "http://codehub.example.edu",
        ALLOW_INSECURE_LOCAL_HTTP: "true",
      }),
    );
    expect(result.success).toBe(false);
  });

  it("rejects placeholder or weak auth secrets and missing Judge0 tokens", () => {
    for (const secret of [
      "replace-with-at-least-32-random-characters",
      "ChangeMe-Admin-2026!ChangeMe-Admin-2026!",
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "short",
    ]) {
      expect(validateEnv(productionEnv({ NEXTAUTH_SECRET: secret })).success).toBe(
        false,
      );
    }

    expect(validateEnv(productionEnv({ JUDGE0_AUTH_TOKEN: undefined })).success).toBe(
      false,
    );
    expect(
      validateEnv(
        productionEnv({
          JUDGE0_AUTH_TOKEN: "replace-with-a-long-random-judge0-token",
        }),
      ).success,
    ).toBe(false);
  });

  it("rejects default or placeholder database passwords in production", () => {
    for (const url of [
      "postgresql://postgres:postgres@postgres:5432/college_code_hub?schema=public",
      "postgresql://postgres:@postgres:5432/college_code_hub?schema=public",
      "postgresql://postgres:replace-with-password@postgres:5432/college_code_hub?schema=public",
      "postgresql://postgres:short@postgres:5432/college_code_hub?schema=public",
    ]) {
      expect(validateEnv(productionEnv({ DATABASE_URL: url })).success).toBe(false);
    }
  });

  it("does not apply production HTTPS rules to development or test", () => {
    const result = validateEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/test?schema=public",
      REDIS_URL: "redis://localhost:6379",
      NEXTAUTH_URL: "http://localhost:3000",
      NEXTAUTH_SECRET: "unit-test-secret-value-that-is-at-least-32-characters",
    });
    expect(result.success).toBe(true);
  });

  it("derives secure cookie usage from the HTTPS scheme only", () => {
    expect(usesSecureCookies("https://codehub.example.edu")).toBe(true);
    expect(usesSecureCookies("http://localhost:3000")).toBe(false);
    expect(usesSecureCookies("not a url")).toBe(false);
  });
});

describe("static security invariants", () => {
  const srcDir = path.resolve(process.cwd(), "src");
  const sourceFiles = [
    ...collectFiles(srcDir, ".ts"),
    ...collectFiles(srcDir, ".tsx"),
  ];
  const read = (file: string) => readFileSync(file, "utf8");

  it("contains no unsafe HTML sinks or dynamic code execution in browser code", () => {
    const forbidden = [
      /dangerouslySetInnerHTML/,
      /\.innerHTML\s*=/,
      /\.outerHTML\s*=/,
      /insertAdjacentHTML/,
      /document\.write/,
      /new Function\s*\(/,
    ];
    const violations: string[] = [];
    for (const file of sourceFiles) {
      const content = read(file);
      for (const pattern of forbidden) {
        if (pattern.test(content)) {
          violations.push(`${path.relative(srcDir, file)} matched ${pattern}`);
        }
      }
      if (
        (file.endsWith(".tsx") || file.includes(`${path.sep}components${path.sep}`)) &&
        /(?<![A-Za-z0-9_.])eval\s*\(/.test(content)
      ) {
        violations.push(`${path.relative(srcDir, file)} matched browser eval`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("protects every mutating API route with same-origin (CSRF) checks", () => {
    const apiDir = path.join(srcDir, "app", "api", "v1");
    const routeFiles = collectFiles(apiDir, "route.ts");
    const mutatingFiles = routeFiles.filter((file) =>
      /export const (POST|PUT|PATCH|DELETE)\b/.test(read(file)),
    );
    expect(mutatingFiles.length).toBeGreaterThan(50);

    const wrapperPattern =
      /with(Admin|Teacher|Student|User)(Mutation|Action)|withAdminMutationParams|withTeacherMutationParams|withStudentMutationParams|withUserMutationParams/;
    const unwrapped = mutatingFiles
      .filter((file) => {
        const content = read(file);
        if (wrapperPattern.test(content)) return false;
        // Custom routes may call the same-origin/JSON guards directly.
        return !(
          content.includes("assertSameOrigin") &&
          content.includes("assertJsonContentType")
        );
      })
      .map((file) => path.relative(srcDir, file));
    expect(unwrapped).toEqual([]);
  });

  it("never wraps mutating exports with the unprotected generic wrapper", () => {
    const apiDir = path.join(srcDir, "app", "api", "v1");
    const routeFiles = collectFiles(apiDir, "route.ts");
    const violations: string[] = [];
    for (const file of routeFiles) {
      const content = read(file);
      if (
        /export const (POST|PUT|PATCH|DELETE)\s*=\s*withApi\b/.test(content) ||
        /export const (POST|PUT|PATCH|DELETE)\s*=\s*withAuthenticatedApi\b/.test(
          content,
        )
      ) {
        if (
          !content.includes("assertSameOrigin") ||
          !(
            content.includes("assertJsonContentType") ||
            /with(Admin|Teacher|Student|User)Action/.test(content)
          )
        ) {
          violations.push(path.relative(srcDir, file));
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
