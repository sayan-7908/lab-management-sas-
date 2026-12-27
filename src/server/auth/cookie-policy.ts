/**
 * Secure cookies are enforced whenever the public application URL is HTTPS.
 * Production environment validation rejects non-HTTPS NEXTAUTH_URL values
 * (except an explicit loopback-only local verification flag).
 */
export function usesSecureCookies(nextAuthUrl: string): boolean {
  try {
    return new URL(nextAuthUrl).protocol === "https:";
  } catch {
    return false;
  }
}
