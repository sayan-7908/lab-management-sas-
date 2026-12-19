import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  changePasswordApiSchema,
  changePasswordFormSchema,
  emailSchema,
  loginFormSchema,
  loginSchema,
  passwordSchema,
  resetPasswordApiSchema,
} from "@/lib/validations/auth";

describe("emailSchema", () => {
  it("trims and lowercases valid emails", () => {
    expect(emailSchema.parse("  User.Name@Example.COM ")).toBe(
      "user.name@example.com",
    );
  });

  it.each([
    "",
    "not-an-email",
    "missing@domain",
    "@example.com",
    "user@",
    `${"a".repeat(250)}@example.com`,
  ])("rejects invalid email %j", (input) => {
    expect(emailSchema.safeParse(input).success).toBe(false);
  });
});

describe("passwordSchema", () => {
  it("accepts a policy-compliant password", () => {
    expect(passwordSchema.safeParse("Strong#Password123").success).toBe(true);
  });

  it.each([
    ["too short", "Ab#12345678"],
    ["missing uppercase", "strong#password123"],
    ["missing lowercase", "STRONG#PASSWORD123"],
    ["missing number", "Strong#Password"],
    ["missing special character", "StrongPassword123"],
    ["too long", `Aa1#${"x".repeat(125)}`],
  ])("rejects a password that is %s", (_label, password) => {
    const result = passwordSchema.safeParse(password);
    expect(result.success).toBe(false);
  });
});

describe("login schemas", () => {
  it("normalizes email and requires a password", () => {
    expect(
      loginSchema.parse({ email: "USER@Example.com ", password: "secret" }),
    ).toEqual({ email: "user@example.com", password: "secret" });
    expect(loginFormSchema.safeParse({ email: "user@example.com", password: "" }).success).toBe(
      false,
    );
  });
});

describe("change password schemas", () => {
  it("rejects reusing the current password", () => {
    const result = changePasswordApiSchema.safeParse({
      currentPassword: "Strong#Password123",
      newPassword: "Strong#Password123",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["newPassword"]);
    }
  });

  it("requires matching confirmation in the form schema", () => {
    const mismatch = changePasswordFormSchema.safeParse({
      currentPassword: "Strong#Password123",
      newPassword: "Another#Password456",
      confirmPassword: "Different#Password789",
    });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) {
      expect(mismatch.error.issues.some((issue) => issue.path[0] === "confirmPassword")).toBe(
        true,
      );
    }

    const valid = changePasswordFormSchema.safeParse({
      currentPassword: "Strong#Password123",
      newPassword: "Another#Password456",
      confirmPassword: "Another#Password456",
    });
    expect(valid.success).toBe(true);
  });
});

describe("resetPasswordApiSchema", () => {
  it("accepts a UUID and rejects other identifiers", () => {
    expect(resetPasswordApiSchema.safeParse({ userId: randomUUID() }).success).toBe(true);
    expect(resetPasswordApiSchema.safeParse({ userId: "not-a-uuid" }).success).toBe(false);
    expect(resetPasswordApiSchema.safeParse({}).success).toBe(false);
  });
});
