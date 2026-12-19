import {
  canRoleAccessPath,
  getSafeCallbackUrl,
  ROLE_HOME_PATH,
  type AppRole,
} from "@/lib/auth/roles";

/**
 * Picks the post-login destination without allowing open redirects or
 * cross-role callback URLs. Forced password changes always take precedence.
 */
export function resolvePostLoginDestination(
  role: AppRole,
  mustChangePassword: boolean,
  callbackUrl: string | null | undefined,
): string {
  if (mustChangePassword) return "/change-password";

  const fallback = ROLE_HOME_PATH[role];
  const safe = getSafeCallbackUrl(callbackUrl, fallback);
  const pathname = safe.split(/[?#]/, 1)[0] ?? "/";

  if (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/change-password" ||
    pathname === "/api" ||
    pathname.startsWith("/api/")
  ) {
    return fallback;
  }

  return canRoleAccessPath(role, pathname) ? safe : fallback;
}
