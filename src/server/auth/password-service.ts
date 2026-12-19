import { randomBytes } from "node:crypto";
import { writeAuditLog } from "@/server/audit/audit";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import {
  AppError,
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";

export interface PasswordChangeContext {
  ipAddress?: string;
  userAgent?: string;
  requestId?: string;
}

/**
 * Generates a policy-compliant temporary password. Uppercase, lowercase,
 * digit, and special character classes are all guaranteed, and the total
 * length is 18 characters.
 */
export function generateTemporaryPassword(): string {
  const randomPart = randomBytes(9).toString("base64url");
  return `Cch!${randomPart}7a`;
}

/**
 * Self-service password change. Increments sessionVersion so every existing
 * session token (including the one used for this request) is immediately
 * invalidated. The client must sign in again with the new password.
 */
export async function changeOwnPassword(input: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  context?: PasswordChangeContext;
}): Promise<{ changed: true; requiresReauthentication: true }> {
  const user = await prisma.user.findFirst({
    where: { id: input.userId, deletedAt: null },
  });
  if (!user) throw new UnauthorizedError();
  if (user.status !== "ACTIVE") {
    throw new ForbiddenError("Your account is not active.", "ACCOUNT_INACTIVE");
  }
  if (input.currentPassword === input.newPassword) {
    throw new BadRequestError(
      "New password must be different from the current password.",
    );
  }

  const currentPasswordValid = await verifyPassword(
    user.passwordHash,
    input.currentPassword,
  );
  if (!currentPasswordValid) {
    throw new AppError(
      400,
      "CURRENT_PASSWORD_INCORRECT",
      "Current password is incorrect.",
    );
  }

  const passwordHash = await hashPassword(input.newPassword);
  const context = input.context;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        sessionVersion: { increment: 1 },
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    await writeAuditLog(
      {
        actorId: user.id,
        actorRole: user.role,
        action: "USER_PASSWORD_CHANGED",
        entityType: "User",
        entityId: user.id,
        metadata: {
          selfService: true,
          forcedChange: user.mustChangePassword,
          sessionsInvalidated: true,
        },
        ipAddress: context?.ipAddress ?? null,
        userAgent: context?.userAgent ?? null,
        requestId: context?.requestId ?? null,
      },
      tx,
    );
  });

  return { changed: true, requiresReauthentication: true };
}

/**
 * Super-admin password reset. Issues a one-time temporary password, requires a
 * password change at next login, clears lockout counters, and invalidates all
 * active sessions for the target account.
 */
export async function resetUserPasswordByAdmin(input: {
  actorId: string;
  targetUserId: string;
  context?: PasswordChangeContext;
}): Promise<{
  userId: string;
  email: string;
  temporaryPassword: string;
  mustChangePassword: true;
}> {
  const actor = await prisma.user.findFirst({
    where: { id: input.actorId, deletedAt: null },
    select: { id: true, role: true, status: true },
  });
  if (!actor || actor.status !== "ACTIVE") throw new UnauthorizedError();
  if (actor.role !== "SUPER_ADMIN") {
    throw new ForbiddenError("Only super admins can reset user passwords.");
  }

  const target = await prisma.user.findFirst({
    where: { id: input.targetUserId, deletedAt: null },
    select: { id: true, email: true, role: true },
  });
  if (!target) throw new NotFoundError("User not found.");
  if (target.role === "SUPER_ADMIN") {
    throw new ForbiddenError(
      "Super admin passwords cannot be reset through this endpoint.",
      "TARGET_NOT_ALLOWED",
    );
  }

  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const context = input.context;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: target.id },
      data: {
        passwordHash,
        mustChangePassword: true,
        sessionVersion: { increment: 1 },
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    await writeAuditLog(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: "ADMIN_PASSWORD_RESET",
        entityType: "User",
        entityId: target.id,
        metadata: {
          targetEmail: target.email,
          targetRole: target.role,
          sessionsInvalidated: true,
          mustChangePassword: true,
        },
        ipAddress: context?.ipAddress ?? null,
        userAgent: context?.userAgent ?? null,
        requestId: context?.requestId ?? null,
      },
      tx,
    );
  });

  return {
    userId: target.id,
    email: target.email,
    temporaryPassword,
    mustChangePassword: true,
  };
}
