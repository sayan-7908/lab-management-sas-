export type AppRole = "SUPER_ADMIN" | "TEACHER" | "STUDENT";

export const ROLE_LABELS: Record<AppRole, string> = {
  SUPER_ADMIN: "Super Admin",
  TEACHER: "Teacher",
  STUDENT: "Student",
};

export const ROLE_HOME_PATH: Record<AppRole, string> = {
  SUPER_ADMIN: "/admin/dashboard",
  TEACHER: "/teacher/dashboard",
  STUDENT: "/student/dashboard",
};

export const ROLE_PREFIX: Record<AppRole, string> = {
  SUPER_ADMIN: "/admin",
  TEACHER: "/teacher",
  STUDENT: "/student",
};

export const ROLE_PROFILE_PATH: Record<AppRole, string> = {
  SUPER_ADMIN: "/admin/profile",
  TEACHER: "/teacher/profile",
  STUDENT: "/student/profile",
};

export const ROLE_ACCENTS: Record<AppRole, string> = {
  SUPER_ADMIN: "Administration",
  TEACHER: "Laboratory workspace",
  STUDENT: "Coding workspace",
};

export function isAppRole(value: unknown): value is AppRole {
  return value === "SUPER_ADMIN" || value === "TEACHER" || value === "STUDENT";
}

export function getRoleHomePath(role: AppRole): string {
  return ROLE_HOME_PATH[role];
}

/** Returns the role that owns a path prefix, or null for shared paths. */
export function getRoleForPath(pathname: string): AppRole | null {
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return "SUPER_ADMIN";
  if (pathname === "/teacher" || pathname.startsWith("/teacher/")) return "TEACHER";
  if (pathname === "/student" || pathname.startsWith("/student/")) return "STUDENT";
  return null;
}

export function canRoleAccessPath(role: AppRole, pathname: string): boolean {
  const requiredRole = getRoleForPath(pathname);
  return requiredRole === null || requiredRole === role;
}

export function isPublicPagePath(pathname: string): boolean {
  return pathname === "/login";
}

export function isAuthInfrastructurePath(pathname: string): boolean {
  return pathname === "/api/auth" || pathname.startsWith("/api/auth/");
}

export function isPublicApiPath(pathname: string): boolean {
  return pathname === "/api/v1/health";
}

export function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

export function isPasswordChangePath(pathname: string): boolean {
  return pathname === "/change-password";
}

/** Prevents open redirects when a callback URL is supplied by the browser. */
export function getSafeCallbackUrl(
  value: string | null | undefined,
  fallback: string,
): string {
  if (!value) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return fallback;
  }
  return value;
}
