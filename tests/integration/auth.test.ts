import { hash } from "@node-rs/argon2";
import { beforeEach, describe, expect, it } from "vitest";
import {
  authenticateCredentials,
  LOCKOUT_DURATION_MS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  type AuthContext,
} from "@/server/auth/authorize";
import { passwordNeedsRehash } from "@/server/auth/password";
import { prisma } from "@/server/db/prisma";
import { createMemoryRateLimiter } from "@/server/rate-limit";
import { createTestUser, resetDatabase } from "../helpers/db";

const context: AuthContext = {
  ip: "203.0.113.5",
  userAgent: "Vitest Agent/1.0",
};

describe("authenticateCredentials", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("authenticates a valid user, records login time, and writes an audit event", async () => {
    const limiter = createMemoryRateLimiter();
    const { user, password } = await createTestUser({
      email: "student@test.local",
      name: "Student One",
      role: "STUDENT",
    });
    const now = new Date("2026-12-19T10:00:00.000Z");

    const result = await authenticateCredentials(
      { email: "  STUDENT@Test.Local ", password },
      context,
      { limiter, now },
    );

    expect(result).toEqual({
      ok: true,
      user: {
        id: user.id,
        name: "Student One",
        email: "student@test.local",
        role: "STUDENT",
        sessionVersion: 0,
      },
    });

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.lastLoginAt?.toISOString()).toBe(now.toISOString());
    expect(updated.failedLoginAttempts).toBe(0);
    expect(updated.lockedUntil).toBeNull();

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { actorId: user.id, action: "AUTH_LOGIN_SUCCESS" },
    });
    expect(audit.entityType).toBe("User");
    expect(audit.entityId).toBe(user.id);
    expect(audit.actorRole).toBe("STUDENT");
    expect(audit.ipAddress).toBe(context.ip);
    expect(audit.userAgent).toBe(context.userAgent);
    expect(audit.metadata).toMatchObject({ passwordRehashed: false });
  });

  it("returns a generic failure for unknown accounts and records an audit event", async () => {
    const limiter = createMemoryRateLimiter();

    const result = await authenticateCredentials(
      { email: "nobody@test.local", password: "Some#Password123" },
      context,
      { limiter },
    );

    expect(result).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "AUTH_LOGIN_FAILED" },
    });
    expect(audit.actorId).toBeNull();
    expect(audit.metadata).toMatchObject({
      email: "nobody@test.local",
      reason: "UNKNOWN_ACCOUNT",
    });
  });

  it("tracks failed attempts and locks the account after five failures", async () => {
    const limiter = createMemoryRateLimiter();
    const { user, password } = await createTestUser({ email: "student@test.local" });
    const start = new Date("2026-12-19T10:00:00.000Z");

    for (let attempt = 1; attempt <= MAX_FAILED_LOGIN_ATTEMPTS - 1; attempt += 1) {
      const result = await authenticateCredentials(
        { email: user.email, password: "Wrong#Password123" },
        context,
        { limiter, now: start },
      );
      expect(result).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });

      const current = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(current.failedLoginAttempts).toBe(attempt);
      expect(current.lockedUntil).toBeNull();
    }

    const fifth = await authenticateCredentials(
      { email: user.email, password: "Wrong#Password123" },
      context,
      { limiter, now: start },
    );
    expect(fifth).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });

    const locked = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(locked.failedLoginAttempts).toBe(0);
    expect(locked.lockedUntil?.toISOString()).toBe(
      new Date(start.getTime() + LOCKOUT_DURATION_MS).toISOString(),
    );
    expect(locked.lastLoginAt).toBeNull();

    const lockAudit = await prisma.auditLog.findFirstOrThrow({
      where: { actorId: user.id, action: "AUTH_ACCOUNT_LOCKED" },
    });
    expect(lockAudit.metadata).toMatchObject({
      reason: "TOO_MANY_FAILED_ATTEMPTS",
      lockoutMinutes: 15,
    });
    expect(
      await prisma.auditLog.count({
        where: { actorId: user.id, action: "AUTH_LOGIN_FAILED" },
      }),
    ).toBe(MAX_FAILED_LOGIN_ATTEMPTS - 1);

    // Even the correct password is rejected while locked.
    const duringLock = await authenticateCredentials(
      { email: user.email, password },
      context,
      { limiter, now: new Date(start.getTime() + 60_000) },
    );
    expect(duringLock).toEqual({ ok: false, reason: "ACCOUNT_LOCKED" });
    const lockedDuring = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(lockedDuring.lastLoginAt).toBeNull();
    expect(
      await prisma.auditLog.count({
        where: { actorId: user.id, metadata: { path: ["reason"], equals: "ACCOUNT_LOCKED" } },
      }),
    ).toBe(1);

    // After the lockout window expires the correct password works again.
    const afterLock = new Date(start.getTime() + LOCKOUT_DURATION_MS + 1_000);
    const recovered = await authenticateCredentials(
      { email: user.email, password },
      context,
      { limiter, now: afterLock },
    );
    expect(recovered.ok).toBe(true);

    const unlocked = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(unlocked.failedLoginAttempts).toBe(0);
    expect(unlocked.lockedUntil).toBeNull();
    expect(unlocked.lastLoginAt?.toISOString()).toBe(afterLock.toISOString());
  });

  it("clears an expired lockout when a subsequent attempt fails", async () => {
    const limiter = createMemoryRateLimiter();
    const { user } = await createTestUser({
      email: "student@test.local",
      lockedUntil: new Date("2026-12-19T09:00:00.000Z"),
    });
    const now = new Date("2026-12-19T10:00:00.000Z");

    const result = await authenticateCredentials(
      { email: user.email, password: "Wrong#Password123" },
      context,
      { limiter, now },
    );
    expect(result).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.failedLoginAttempts).toBe(1);
    expect(updated.lockedUntil).toBeNull();
  });

  it.each([
    ["inactive", { status: "INACTIVE" as const }],
    ["suspended", { status: "SUSPENDED" as const }],
    ["deleted", { deletedAt: new Date("2026-01-01T00:00:00.000Z") }],
  ])("rejects %s accounts even with the correct password", async (_label, overrides) => {
    const limiter = createMemoryRateLimiter();
    const { user, password } = await createTestUser({
      email: "student@test.local",
      ...overrides,
    });

    const result = await authenticateCredentials(
      { email: user.email, password },
      context,
      { limiter },
    );

    expect(result).toEqual({ ok: false, reason: "ACCOUNT_INACTIVE" });
    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(unchanged.lastLoginAt).toBeNull();

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "AUTH_LOGIN_FAILED", actorId: user.id },
    });
    expect(audit.metadata).toMatchObject({ reason: "ACCOUNT_INACTIVE" });
  });

  it("rate limits repeated attempts per IP address", async () => {
    const limiter = createMemoryRateLimiter();
    const limits = {
      perIp: { limit: 2, windowSeconds: 300 },
      perEmail: { limit: 10, windowSeconds: 300 },
    };

    for (const email of ["a@test.local", "b@test.local"]) {
      const result = await authenticateCredentials(
        { email, password: "Wrong#Password123" },
        context,
        { limiter, limits },
      );
      expect(result).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });
    }

    const blocked = await authenticateCredentials(
      { email: "c@test.local", password: "Wrong#Password123" },
      context,
      { limiter, limits },
    );
    expect(blocked).toEqual({ ok: false, reason: "RATE_LIMITED" });
  });

  it("rate limits repeated attempts per email across different IPs", async () => {
    const limiter = createMemoryRateLimiter();
    const limits = {
      perIp: { limit: 10, windowSeconds: 300 },
      perEmail: { limit: 2, windowSeconds: 300 },
    };

    for (const ip of ["203.0.113.1", "203.0.113.2"]) {
      const result = await authenticateCredentials(
        { email: "target@test.local", password: "Wrong#Password123" },
        { ip },
        { limiter, limits },
      );
      expect(result).toEqual({ ok: false, reason: "INVALID_CREDENTIALS" });
    }

    const blocked = await authenticateCredentials(
      { email: "target@test.local", password: "Wrong#Password123" },
      { ip: "203.0.113.3" },
      { limiter, limits },
    );
    expect(blocked).toEqual({ ok: false, reason: "RATE_LIMITED" });

    const rateLimitAudit = await prisma.auditLog.findFirstOrThrow({
      where: {
        action: "AUTH_LOGIN_FAILED",
        metadata: { path: ["reason"], equals: "RATE_LIMITED" },
      },
    });
    expect(rateLimitAudit.actorId).toBeNull();
    expect(rateLimitAudit.ipAddress).toBe("203.0.113.3");
    expect(rateLimitAudit.metadata).toMatchObject({
      email: "target@test.local",
      reason: "RATE_LIMITED",
    });
  });

  it("rejects malformed credentials without consuming limits or writing audits", async () => {
    const limiter = createMemoryRateLimiter();

    const invalidEmail = await authenticateCredentials(
      { email: "not-an-email", password: "whatever" },
      context,
      { limiter },
    );
    const missingPassword = await authenticateCredentials(
      { email: "student@test.local", password: "" },
      context,
      { limiter },
    );
    const missingBody = await authenticateCredentials(undefined, context, { limiter });

    expect(invalidEmail).toEqual({ ok: false, reason: "INVALID_INPUT" });
    expect(missingPassword).toEqual({ ok: false, reason: "INVALID_INPUT" });
    expect(missingBody).toEqual({ ok: false, reason: "INVALID_INPUT" });
    expect(await prisma.auditLog.count()).toBe(0);
  });

  it("rehashes passwords stored with weaker Argon2 parameters after a successful login", async () => {
    const limiter = createMemoryRateLimiter();
    const { user, password } = await createTestUser({ email: "student@test.local" });
    const weakHash = await hash(password, {
      memoryCost: 4_096,
      timeCost: 1,
      parallelism: 1,
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: weakHash },
    });
    expect(passwordNeedsRehash(weakHash)).toBe(true);

    const result = await authenticateCredentials(
      { email: user.email, password },
      context,
      { limiter },
    );
    expect(result.ok).toBe(true);

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.passwordHash).not.toBe(weakHash);
    expect(passwordNeedsRehash(updated.passwordHash)).toBe(false);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { actorId: user.id, action: "AUTH_LOGIN_SUCCESS" },
    });
    expect(audit.metadata).toMatchObject({ passwordRehashed: true });
  });
});
