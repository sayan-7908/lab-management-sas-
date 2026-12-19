import { cache } from "react";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import type { Prisma } from "@prisma/client";
import { getAuthOptions } from "@/server/auth/auth-options";
import { isSessionStillValid } from "@/server/auth/session-validation";
import { prisma } from "@/server/db/prisma";
import { ROLE_HOME_PATH, type AppRole } from "@/lib/auth/roles";
import { logger } from "@/server/observability/logger";

export { isSessionStillValid } from "@/server/auth/session-validation";

const sessionUserSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  phone: true,
  avatarUrl: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  sessionVersion: true,
  deletedAt: true,
  student: {
    select: {
      studentId: true,
      rollNumber: true,
      admissionYear: true,
      department: { select: { code: true, name: true } },
      currentSemester: { select: { number: true, label: true } },
      batch: { select: { code: true, name: true } },
    },
  },
  teacher: {
    select: {
      teacherId: true,
      designation: true,
      department: { select: { code: true, name: true } },
    },
  },
} satisfies Prisma.UserSelect;

type DatabaseSessionUser = Prisma.UserGetPayload<{
  select: typeof sessionUserSelect;
}>;

export type SessionUser = Omit<DatabaseSessionUser, "deletedAt" | "sessionVersion"> & {
  sessionVersion: number;
};

/**
 * Loads the signed-in user directly from PostgreSQL and verifies the JWT
 * claims against current database state. Returns null for missing, expired,
 * revoked, or stale sessions. Use this in route handlers (fresh read).
 */
export async function loadCurrentUser(): Promise<SessionUser | null> {
  let session;
  try {
    session = await getServerSession(getAuthOptions());
  } catch (error) {
    logger.warn("auth.session_read_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }

  const tokenUser = session?.user;
  if (!tokenUser?.id) return null;

  try {
    const dbUser = await prisma.user.findUnique({
      where: { id: tokenUser.id },
      select: sessionUserSelect,
    });
    if (!dbUser) return null;

    if (
      !isSessionStillValid(dbUser, {
        id: tokenUser.id,
        role: tokenUser.role,
        sessionVersion: tokenUser.sessionVersion,
      })
    ) {
      return null;
    }

    const { deletedAt: _deletedAt, ...safeUser } = dbUser;
    void _deletedAt;
    return safeUser;
  } catch (error) {
    logger.error("auth.session_db_lookup_failed", { error });
    return null;
  }
}

/** Request-memoized variant for Server Components and layouts. */
export const getCurrentUser = cache(loadCurrentUser);

/** Requires a valid session and completed password setup. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  return user;
}

/** Requires a valid session with the given role. */
export async function requireRole(role: AppRole): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/change-password");
  if (user.role !== role) redirect(ROLE_HOME_PATH[user.role]);
  return user;
}

/** Requires only a valid session; used by the change-password screen. */
export async function requireSessionForPasswordChange(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}
