import { beforeEach, describe, expect, it } from "vitest";
import { passwordSchema } from "@/lib/validations/auth";
import { authenticateCredentials } from "@/server/auth/authorize";
import {
  changeOwnPassword,
  generateTemporaryPassword,
  resetUserPasswordByAdmin,
} from "@/server/auth/password-service";
import { verifyPassword } from "@/server/auth/password";
import { isSessionStillValid } from "@/server/auth/session-validation";
import { prisma } from "@/server/db/prisma";
import { createMemoryRateLimiter } from "@/server/rate-limit";
import { createTestUser, resetDatabase, TEST_PASSWORD } from "../helpers/db";

const NEW_PASSWORD = "BrandNew#Password456";
const changeContext = {
  ipAddress: "203.0.113.7",
  userAgent: "Vitest Agent/1.0",
  requestId: "req-password-1234",
};

describe("generateTemporaryPassword", () => {
  it("generates unique, policy-compliant 18-character passwords", () => {
    const generated = new Set<string>();
    for (let index = 0; index < 25; index += 1) {
      const password = generateTemporaryPassword();
      expect(password).toHaveLength(18);
      expect(passwordSchema.safeParse(password).success).toBe(true);
      generated.add(password);
    }
    expect(generated.size).toBe(25);
  });
});

describe("changeOwnPassword", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("changes the password, clears forced-change state, bumps sessionVersion, and audits", async () => {
    const { user, password } = await createTestUser({
      email: "student@test.local",
      role: "STUDENT",
      mustChangePassword: true,
      sessionVersion: 2,
      failedLoginAttempts: 3,
      lockedUntil: new Date("2026-12-19T12:00:00.000Z"),
    });

    const oldToken = { id: user.id, role: user.role, sessionVersion: 2 };
    expect(isSessionStillValid(user, oldToken)).toBe(true);

    const result = await changeOwnPassword({
      userId: user.id,
      currentPassword: password,
      newPassword: NEW_PASSWORD,
      context: changeContext,
    });
    expect(result).toEqual({ changed: true, requiresReauthentication: true });

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.sessionVersion).toBe(3);
    expect(updated.mustChangePassword).toBe(false);
    expect(updated.failedLoginAttempts).toBe(0);
    expect(updated.lockedUntil).toBeNull();
    await expect(verifyPassword(updated.passwordHash, NEW_PASSWORD)).resolves.toBe(true);
    await expect(verifyPassword(updated.passwordHash, password)).resolves.toBe(false);

    // Every token minted before the change is now invalid.
    expect(isSessionStillValid(updated, oldToken)).toBe(false);
    expect(
      isSessionStillValid(updated, { ...oldToken, sessionVersion: updated.sessionVersion }),
    ).toBe(true);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "USER_PASSWORD_CHANGED", entityId: user.id },
    });
    expect(audit.actorId).toBe(user.id);
    expect(audit.actorRole).toBe("STUDENT");
    expect(audit.entityType).toBe("User");
    expect(audit.ipAddress).toBe(changeContext.ipAddress);
    expect(audit.userAgent).toBe(changeContext.userAgent);
    expect(audit.requestId).toBe(changeContext.requestId);
    expect(audit.metadata).toMatchObject({
      selfService: true,
      forcedChange: true,
      sessionsInvalidated: true,
    });
  });

  it("rejects an incorrect current password without changing anything", async () => {
    const { user } = await createTestUser({
      email: "student@test.local",
      mustChangePassword: true,
    });

    await expect(
      changeOwnPassword({
        userId: user.id,
        currentPassword: "Wrong#Password123",
        newPassword: NEW_PASSWORD,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "CURRENT_PASSWORD_INCORRECT" });

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(unchanged.passwordHash).toBe(user.passwordHash);
    expect(unchanged.sessionVersion).toBe(0);
    expect(unchanged.mustChangePassword).toBe(true);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("rejects reusing the current password", async () => {
    const { user, password } = await createTestUser({ email: "student@test.local" });

    await expect(
      changeOwnPassword({
        userId: user.id,
        currentPassword: password,
        newPassword: password,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "BAD_REQUEST" });

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(unchanged.sessionVersion).toBe(0);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("rejects inactive, deleted, and missing accounts", async () => {
    const inactive = await createTestUser({
      email: "inactive@test.local",
      status: "INACTIVE",
    });
    await expect(
      changeOwnPassword({
        userId: inactive.user.id,
        currentPassword: inactive.password,
        newPassword: NEW_PASSWORD,
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "ACCOUNT_INACTIVE" });

    const deleted = await createTestUser({
      email: "deleted@test.local",
      deletedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    await expect(
      changeOwnPassword({
        userId: deleted.user.id,
        currentPassword: deleted.password,
        newPassword: NEW_PASSWORD,
      }),
    ).rejects.toMatchObject({ statusCode: 401, code: "UNAUTHORIZED" });

    await expect(
      changeOwnPassword({
        userId: "00000000-0000-4000-8000-000000000000",
        currentPassword: TEST_PASSWORD,
        newPassword: NEW_PASSWORD,
      }),
    ).rejects.toMatchObject({ statusCode: 401, code: "UNAUTHORIZED" });

    expect(await prisma.auditLog.count()).toBe(0);
  });
});

describe("resetUserPasswordByAdmin", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function createAdmin() {
    return createTestUser({
      email: "admin@test.local",
      name: "Admin User",
      role: "SUPER_ADMIN",
    });
  }

  it("issues a one-time temporary password, forces change, invalidates sessions, and audits", async () => {
    const admin = await createAdmin();
    const lockedUntil = new Date("2026-12-19T12:00:00.000Z");
    const target = await createTestUser({
      email: "teacher@test.local",
      name: "Teacher One",
      role: "TEACHER",
      mustChangePassword: false,
      sessionVersion: 4,
      failedLoginAttempts: 3,
      lockedUntil,
    });

    const result = await resetUserPasswordByAdmin({
      actorId: admin.user.id,
      targetUserId: target.user.id,
      context: changeContext,
    });

    expect(result.userId).toBe(target.user.id);
    expect(result.email).toBe("teacher@test.local");
    expect(result.mustChangePassword).toBe(true);
    expect(result.temporaryPassword).toHaveLength(18);
    expect(passwordSchema.safeParse(result.temporaryPassword).success).toBe(true);

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: target.user.id } });
    expect(updated.mustChangePassword).toBe(true);
    expect(updated.sessionVersion).toBe(5);
    expect(updated.failedLoginAttempts).toBe(0);
    expect(updated.lockedUntil).toBeNull();
    await expect(
      verifyPassword(updated.passwordHash, result.temporaryPassword),
    ).resolves.toBe(true);
    await expect(verifyPassword(updated.passwordHash, target.password)).resolves.toBe(false);

    const oldToken = { id: target.user.id, role: target.user.role, sessionVersion: 4 };
    expect(isSessionStillValid(updated, oldToken)).toBe(false);
    expect(
      isSessionStillValid(updated, { ...oldToken, sessionVersion: updated.sessionVersion }),
    ).toBe(true);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "ADMIN_PASSWORD_RESET", entityId: target.user.id },
    });
    expect(audit.actorId).toBe(admin.user.id);
    expect(audit.actorRole).toBe("SUPER_ADMIN");
    expect(audit.entityType).toBe("User");
    expect(audit.ipAddress).toBe(changeContext.ipAddress);
    expect(audit.userAgent).toBe(changeContext.userAgent);
    expect(audit.requestId).toBe(changeContext.requestId);
    expect(audit.metadata).toMatchObject({
      targetEmail: "teacher@test.local",
      targetRole: "TEACHER",
      sessionsInvalidated: true,
      mustChangePassword: true,
    });

    // The user can sign in with the temporary password and is still flagged to change it.
    const login = await authenticateCredentials(
      { email: target.user.email, password: result.temporaryPassword },
      { ip: "203.0.113.9" },
      { limiter: createMemoryRateLimiter() },
    );
    expect(login.ok).toBe(true);
    const afterLogin = await prisma.user.findUniqueOrThrow({ where: { id: target.user.id } });
    expect(afterLogin.mustChangePassword).toBe(true);
    expect(afterLogin.sessionVersion).toBe(5);
  });

  it("generates a different temporary password each time", async () => {
    const admin = await createAdmin();
    const target = await createTestUser({
      email: "student@test.local",
      role: "STUDENT",
    });

    const first = await resetUserPasswordByAdmin({
      actorId: admin.user.id,
      targetUserId: target.user.id,
    });
    const second = await resetUserPasswordByAdmin({
      actorId: admin.user.id,
      targetUserId: target.user.id,
    });

    expect(first.temporaryPassword).not.toBe(second.temporaryPassword);
    const updated = await prisma.user.findUniqueOrThrow({ where: { id: target.user.id } });
    expect(updated.sessionVersion).toBe(2);
    await expect(
      verifyPassword(updated.passwordHash, second.temporaryPassword),
    ).resolves.toBe(true);
  });

  it("rejects non-super-admin actors and inactive or missing actors", async () => {
    const teacher = await createTestUser({
      email: "teacher@test.local",
      role: "TEACHER",
    });
    const target = await createTestUser({
      email: "student@test.local",
      role: "STUDENT",
    });

    await expect(
      resetUserPasswordByAdmin({ actorId: teacher.user.id, targetUserId: target.user.id }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });

    const inactiveAdmin = await createTestUser({
      email: "inactive-admin@test.local",
      role: "SUPER_ADMIN",
      status: "INACTIVE",
    });
    await expect(
      resetUserPasswordByAdmin({
        actorId: inactiveAdmin.user.id,
        targetUserId: target.user.id,
      }),
    ).rejects.toMatchObject({ statusCode: 401, code: "UNAUTHORIZED" });

    await expect(
      resetUserPasswordByAdmin({
        actorId: "00000000-0000-4000-8000-000000000000",
        targetUserId: target.user.id,
      }),
    ).rejects.toMatchObject({ statusCode: 401, code: "UNAUTHORIZED" });

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: target.user.id } });
    expect(unchanged.sessionVersion).toBe(0);
    expect(unchanged.passwordHash).toBe(target.user.passwordHash);
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("rejects missing, deleted, and super-admin targets", async () => {
    const admin = await createAdmin();
    const otherAdmin = await createTestUser({
      email: "admin2@test.local",
      role: "SUPER_ADMIN",
    });
    const deletedTarget = await createTestUser({
      email: "deleted@test.local",
      deletedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    await expect(
      resetUserPasswordByAdmin({ actorId: admin.user.id, targetUserId: otherAdmin.user.id }),
    ).rejects.toMatchObject({ statusCode: 403, code: "TARGET_NOT_ALLOWED" });

    await expect(
      resetUserPasswordByAdmin({ actorId: admin.user.id, targetUserId: admin.user.id }),
    ).rejects.toMatchObject({ statusCode: 403, code: "TARGET_NOT_ALLOWED" });

    await expect(
      resetUserPasswordByAdmin({
        actorId: admin.user.id,
        targetUserId: deletedTarget.user.id,
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });

    await expect(
      resetUserPasswordByAdmin({
        actorId: admin.user.id,
        targetUserId: "00000000-0000-4000-8000-000000000000",
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });

    const unchangedOtherAdmin = await prisma.user.findUniqueOrThrow({
      where: { id: otherAdmin.user.id },
    });
    expect(unchangedOtherAdmin.sessionVersion).toBe(0);
    expect(unchangedOtherAdmin.mustChangePassword).toBe(false);
    expect(await prisma.auditLog.count()).toBe(0);
  });
});
