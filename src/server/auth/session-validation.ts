import type { Role, UserStatus } from "@prisma/client";
import { isAppRole } from "@/lib/auth/roles";

export interface SessionTokenClaims {
  id?: unknown;
  role?: unknown;
  sessionVersion?: unknown;
}

export interface SessionValidationUser {
  status: UserStatus;
  deletedAt: Date | null;
  sessionVersion: number;
  role: Role;
}

/**
 * Pure check used by the session data-access layer and tests. A token is only
 * valid while the account is active, not deleted, has the same role, and its
 * sessionVersion matches the database value.
 */
export function isSessionStillValid(
  dbUser: SessionValidationUser,
  token: SessionTokenClaims,
): boolean {
  if (dbUser.deletedAt) return false;
  if (dbUser.status !== "ACTIVE") return false;
  if (typeof token.id !== "string" || token.id.length === 0) return false;
  if (!isAppRole(token.role) || token.role !== dbUser.role) return false;
  return (
    typeof token.sessionVersion === "number" &&
    token.sessionVersion === dbUser.sessionVersion
  );
}
