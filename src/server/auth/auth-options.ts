import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { getEnv } from "@/env";
import { isAppRole } from "@/lib/auth/roles";
import { authenticateCredentials } from "@/server/auth/authorize";
import { writeAuditLog } from "@/server/audit/audit";
import { logger as appLogger } from "@/server/observability/logger";
import { getClientIp, getUserAgent } from "@/server/api/request";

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

/**
 * Builds the Auth.js configuration. Kept as a function so environment
 * validation happens lazily at request time instead of during build/module
 * import.
 */
export function getAuthOptions(): NextAuthOptions {
  const env = getEnv();

  return {
    secret: env.NEXTAUTH_SECRET,
    useSecureCookies: usesSecureCookies(env.NEXTAUTH_URL),
    session: {
      strategy: "jwt",
      maxAge: env.SESSION_MAX_AGE_SECONDS,
    },
    jwt: {
      maxAge: env.SESSION_MAX_AGE_SECONDS,
    },
    pages: {
      signIn: "/login",
      error: "/login",
    },
    providers: [
      CredentialsProvider({
        id: "credentials",
        name: "Email and password",
        credentials: {
          email: { label: "Email", type: "email" },
          password: { label: "Password", type: "password" },
        },
        async authorize(credentials, req) {
          if (!credentials) return null;

          const result = await authenticateCredentials(
            { email: credentials.email, password: credentials.password },
            {
              ip: getClientIp(req.headers),
              userAgent: getUserAgent(req.headers),
            },
          );

          if (!result.ok) return null;

          return {
            id: result.user.id,
            name: result.user.name,
            email: result.user.email,
            role: result.user.role,
            sessionVersion: result.user.sessionVersion,
          };
        },
      }),
    ],
    callbacks: {
      async jwt({ token, user }) {
        if (user) {
          token.id = user.id;
          token.sub = user.id;
          token.role = user.role;
          token.sessionVersion = user.sessionVersion;
        }
        return token;
      },
      async session({ session, token }) {
        if (!session.user) return session;
        if (typeof token.id === "string") session.user.id = token.id;
        if (isAppRole(token.role)) session.user.role = token.role;
        if (typeof token.sessionVersion === "number") {
          session.user.sessionVersion = token.sessionVersion;
        }
        return session;
      },
      async redirect({ url, baseUrl }) {
        if (url.startsWith("/")) return `${baseUrl}${url}`;
        try {
          if (new URL(url).origin === new URL(baseUrl).origin) return url;
        } catch {
          // Fall through to base URL for malformed redirect targets.
        }
        return baseUrl;
      },
    },
    events: {
      async signOut({ token }) {
        const userId = typeof token.id === "string" ? token.id : token.sub;
        if (!userId) return;
        try {
          await writeAuditLog({
            actorId: userId,
            actorRole: isAppRole(token.role) ? token.role : null,
            action: "AUTH_LOGOUT",
            entityType: "User",
            entityId: userId,
          });
        } catch (error) {
          appLogger.warn("audit.logout_write_failed", {
            error: error instanceof Error ? error.message : "unknown",
          });
        }
      },
    },
    logger: {
      error(code, metadata) {
        const detail =
          metadata instanceof Error
            ? { name: metadata.name, message: metadata.message }
            : {
                error:
                  metadata && typeof metadata === "object" && "error" in metadata
                    ? metadata.error instanceof Error
                      ? { name: metadata.error.name, message: metadata.error.message }
                      : String(metadata.error)
                    : undefined,
              };
        appLogger.error(`nextauth.${code}`, detail);
      },
      warn(code) {
        appLogger.warn(`nextauth.${code}`);
      },
      debug(code, metadata) {
        appLogger.debug(`nextauth.${code}`, { metadata });
      },
    },
  };
}
