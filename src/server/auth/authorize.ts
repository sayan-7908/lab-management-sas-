import { createHash } from "node:crypto";
import { loginSchema } from "@/lib/validations/auth";
import type { AppRole } from "@/lib/auth/roles";
import { writeAuditLog, type AuditLogInput } from "@/server/audit/audit";
import { prisma } from "@/server/db/prisma";
import { hashPassword, passwordNeedsRehash, verifyPassword } from "@/server/auth/password";
import { logger } from "@/server/observability/logger";
import {
  getRateLimiter,
  type RateLimiter,
} from "@/server/rate-limit";

export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export interface AuthRateLimitRule {
  limit: number;
  windowSeconds: number;
}

export interface AuthRateLimits {
  perIp: AuthRateLimitRule;
  perEmail: AuthRateLimitRule;
}

export const DEFAULT_AUTH_RATE_LIMITS: AuthRateLimits = {
  perIp: { limit: 20, windowSeconds: 5 * 60 },
  perEmail: { limit: 10, windowSeconds: 5 * 60 },
};

export interface AuthContext {
  ip: string;
  userAgent?: string;
}

export interface AuthSuccess {
  ok: true;
  user: {
    id: string;
    name: string;
    email: string;
    role: AppRole;
    sessionVersion: number;
  };
}

export type AuthFailureReason =
  | "INVALID_INPUT"
  | "RATE_LIMITED"
  | "ACCOUNT_INACTIVE"
  | "ACCOUNT_LOCKED"
  | "INVALID_CREDENTIALS";

export interface AuthFailure {
  ok: false;
  reason: AuthFailureReason;
}

export type AuthResult = AuthSuccess | AuthFailure;

export interface AuthenticateOptions {
  limiter?: RateLimiter;
  limits?: Partial<AuthRateLimits>;
  now?: Date;
}

function hashIdentifier(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

async function safeAudit(input: AuditLogInput): Promise<void> {
  try {
    await writeAuditLog(input);
  } catch (error) {
    logger.warn("audit.write_failed", {
      action: input.action,
      error: error instanceof Error ? error.message : "unknown",
    });
  }
}

/**
 * Verifies credentials and applies lockout, rate limiting, rehash, and audit
 * rules. Returns structured reasons for tests/logging; the Auth.js provider
 * intentionally converts every failure into a generic sign-in failure so the
 * browser cannot enumerate accounts or lockout state.
 */
export async function authenticateCredentials(
  rawCredentials: { email?: unknown; password?: unknown } | undefined,
  context: AuthContext,
  options: AuthenticateOptions = {},
): Promise<AuthResult> {
  const parsed = loginSchema.safeParse(rawCredentials);
  if (!parsed.success) {
    return { ok: false, reason: "INVALID_INPUT" };
  }

  const { email, password } = parsed.data;
  const now = options.now ?? new Date();
  const limiter = options.limiter ?? getRateLimiter();
  const limits: AuthRateLimits = {
    perIp: options.limits?.perIp ?? DEFAULT_AUTH_RATE_LIMITS.perIp,
    perEmail: options.limits?.perEmail ?? DEFAULT_AUTH_RATE_LIMITS.perEmail,
  };
  const ipAddress = context.ip || "unknown";
  const userAgent = context.userAgent ?? null;

  const ipLimit = await limiter.consume(
    `login:ip:${ipAddress}`,
    limits.perIp.limit,
    limits.perIp.windowSeconds,
  );
  if (!ipLimit.allowed) {
    logger.warn("auth.login_rate_limited", { scope: "ip" });
    return { ok: false, reason: "RATE_LIMITED" };
  }

  const emailLimit = await limiter.consume(
    `login:email:${hashIdentifier(email)}`,
    limits.perEmail.limit,
    limits.perEmail.windowSeconds,
  );
  if (!emailLimit.allowed) {
    logger.warn("auth.login_rate_limited", { scope: "email" });
    await safeAudit({
      action: "AUTH_LOGIN_FAILED",
      entityType: "Auth",
      metadata: { email, reason: "RATE_LIMITED" },
      ipAddress,
      userAgent,
    });
    return { ok: false, reason: "RATE_LIMITED" };
  }

  // Case-insensitive lookup works even if a legacy row was written with
  // uppercase characters; the lower(email) unique index prevents duplicates.
  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
  });

  if (!user) {
    await safeAudit({
      action: "AUTH_LOGIN_FAILED",
      entityType: "Auth",
      metadata: { email, reason: "UNKNOWN_ACCOUNT" },
      ipAddress,
      userAgent,
    });
    return { ok: false, reason: "INVALID_CREDENTIALS" };
  }

  if (user.deletedAt || user.status !== "ACTIVE") {
    await safeAudit({
      actorId: user.id,
      actorRole: user.role,
      action: "AUTH_LOGIN_FAILED",
      entityType: "User",
      entityId: user.id,
      metadata: { reason: "ACCOUNT_INACTIVE", status: user.status },
      ipAddress,
      userAgent,
    });
    return { ok: false, reason: "ACCOUNT_INACTIVE" };
  }

  if (user.lockedUntil && user.lockedUntil > now) {
    await safeAudit({
      actorId: user.id,
      actorRole: user.role,
      action: "AUTH_LOGIN_FAILED",
      entityType: "User",
      entityId: user.id,
      metadata: { reason: "ACCOUNT_LOCKED" },
      ipAddress,
      userAgent,
    });
    return { ok: false, reason: "ACCOUNT_LOCKED" };
  }

  const passwordValid = await verifyPassword(user.passwordHash, password);
  if (!passwordValid) {
    const attemptedCount = user.failedLoginAttempts + 1;
    const shouldLock = attemptedCount >= MAX_FAILED_LOGIN_ATTEMPTS;
    const lockedUntil = shouldLock
      ? new Date(now.getTime() + LOCKOUT_DURATION_MS)
      : null;

    await prisma.user.update({
      where: { id: user.id },
      data: shouldLock
        ? { failedLoginAttempts: 0, lockedUntil }
        : { failedLoginAttempts: attemptedCount, lockedUntil: null },
    });

    await safeAudit({
      actorId: user.id,
      actorRole: user.role,
      action: shouldLock ? "AUTH_ACCOUNT_LOCKED" : "AUTH_LOGIN_FAILED",
      entityType: "User",
      entityId: user.id,
      metadata: shouldLock
        ? { reason: "TOO_MANY_FAILED_ATTEMPTS", lockoutMinutes: 15 }
        : { reason: "INVALID_PASSWORD", failedAttempts: attemptedCount },
      ipAddress,
      userAgent,
    });
    logger.warn("auth.login_failed", {
      userId: user.id,
      locked: shouldLock,
    });
    return { ok: false, reason: "INVALID_CREDENTIALS" };
  }

  const needsRehash = passwordNeedsRehash(user.passwordHash);
  const rehashedPassword = needsRehash ? await hashPassword(password) : undefined;
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      lastLoginAt: now,
      failedLoginAttempts: 0,
      lockedUntil: null,
      ...(rehashedPassword ? { passwordHash: rehashedPassword } : {}),
    },
  });

  await safeAudit({
    actorId: updated.id,
    actorRole: updated.role,
    action: "AUTH_LOGIN_SUCCESS",
    entityType: "User",
    entityId: updated.id,
    metadata: { passwordRehashed: needsRehash },
    ipAddress,
    userAgent,
  });

  return {
    ok: true,
    user: {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      role: updated.role,
      sessionVersion: updated.sessionVersion,
    },
  };
}
