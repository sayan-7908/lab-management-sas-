import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";
import {
  getRoleForPath,
  getSafeCallbackUrl,
  isApiPath,
  isAppRole,
  isAuthInfrastructurePath,
  isPublicApiPath,
  ROLE_HOME_PATH,
} from "@/lib/auth/roles";
import {
  API_CONTENT_SECURITY_POLICY,
  applySecurityHeaders,
  buildContentSecurityPolicy,
} from "@/lib/security/headers";

const PRIVATE_NO_STORE = "private, no-store, max-age=0";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const PROTECTED_PAGE_PREFIXES = [
  "/change-password",
  "/admin",
  "/teacher",
  "/student",
  "/notifications",
  "/search",
];

function resolveRequestId(request: NextRequest): string {
  const incoming = request.headers.get("x-request-id");
  if (incoming && REQUEST_ID_PATTERN.test(incoming)) return incoming;
  return crypto.randomUUID();
}

function generateNonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}

function isProtectedPagePath(pathname: string): boolean {
  return PROTECTED_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function requestUsesHttps(request: NextRequest): boolean {
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https") return true;
  if (request.nextUrl.protocol === "https:") return true;
  const configured = process.env.NEXTAUTH_URL;
  return typeof configured === "string" && configured.startsWith("https://");
}

/**
 * Creates the outgoing response for a document/API request with security
 * headers and the per-request CSP applied.
 */
function continueWithSecurity(
  request: NextRequest,
  options: {
    contentSecurityPolicy: string;
    requestHeaders?: Headers;
  },
): NextResponse {
  const response = NextResponse.next(
    options.requestHeaders
      ? { request: { headers: options.requestHeaders } }
      : undefined,
  );
  applySecurityHeaders(response.headers, {
    contentSecurityPolicy: options.contentSecurityPolicy,
  });
  return response;
}

function apiError(
  request: NextRequest,
  status: number,
  code: string,
  message: string,
): NextResponse {
  const requestId = resolveRequestId(request);
  const response = NextResponse.json(
    { error: { code, message }, requestId },
    {
      status,
      headers: {
        "Cache-Control": PRIVATE_NO_STORE,
        "X-Request-Id": requestId,
      },
    },
  );
  applySecurityHeaders(response.headers, {
    contentSecurityPolicy: API_CONTENT_SECURITY_POLICY,
  });
  return response;
}

async function readToken(request: NextRequest) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  try {
    return await getToken({ req: request, secret });
  } catch {
    return null;
  }
}

/**
 * Optimistic route guard plus Phase 7 security headers.
 *
 * Auth.js endpoints and public API routes manage their own responses but still
 * receive security headers. Page documents receive a per-request nonce-based
 * Content-Security-Policy that Next.js propagates to framework scripts.
 * The real security boundary is the server-side data-access layer, which
 * re-checks status, role, and sessionVersion against PostgreSQL per request.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isApi = isApiPath(pathname);

  if (isAuthInfrastructurePath(pathname) || isPublicApiPath(pathname)) {
    return continueWithSecurity(request, {
      contentSecurityPolicy: isApi
        ? API_CONTENT_SECURITY_POLICY
        : buildContentSecurityPolicy({
            development: process.env.NODE_ENV === "development",
            upgradeInsecureRequests: requestUsesHttps(request),
          }),
    });
  }

  if (isApi) {
    const token = await readToken(request);
    const userId =
      token && typeof token.id === "string"
        ? token.id
        : token && typeof token.sub === "string"
          ? token.sub
          : null;

    if (!token || !userId || !isAppRole(token.role)) {
      return apiError(request, 401, "UNAUTHORIZED", "Authentication required.");
    }

    if (
      (pathname === "/api/v1/admin" || pathname.startsWith("/api/v1/admin/")) &&
      token.role !== "SUPER_ADMIN"
    ) {
      return apiError(
        request,
        403,
        "FORBIDDEN",
        "You do not have permission to access this resource.",
      );
    }

    return continueWithSecurity(request, {
      contentSecurityPolicy: API_CONTENT_SECURITY_POLICY,
    });
  }

  // Every page/document gets a fresh nonce so Next.js can nonce its scripts.
  const nonce = generateNonce();
  const development = process.env.NODE_ENV === "development";
  const csp = buildContentSecurityPolicy({
    nonce,
    development,
    upgradeInsecureRequests: requestUsesHttps(request),
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  // The root and login pages perform full database-backed checks themselves.
  // Letting /login through avoids redirect loops for stale/revoked tokens.
  if (pathname === "/" || pathname === "/login") {
    return continueWithSecurity(request, {
      contentSecurityPolicy: csp,
      requestHeaders,
    });
  }

  if (!isProtectedPagePath(pathname)) {
    return continueWithSecurity(request, {
      contentSecurityPolicy: csp,
      requestHeaders,
    });
  }

  const token = await readToken(request);
  const userId =
    token && typeof token.id === "string"
      ? token.id
      : token && typeof token.sub === "string"
        ? token.sub
        : null;

  if (!token || !userId || !isAppRole(token.role)) {
    const loginUrl = new URL("/login", request.url);
    const callbackUrl = `${pathname}${request.nextUrl.search}`;
    loginUrl.searchParams.set(
      "callbackUrl",
      getSafeCallbackUrl(callbackUrl, "/"),
    );
    const response = NextResponse.redirect(loginUrl);
    applySecurityHeaders(response.headers, { contentSecurityPolicy: csp });
    return response;
  }

  const requiredRole = getRoleForPath(pathname);
  if (requiredRole && token.role !== requiredRole) {
    const response = NextResponse.redirect(
      new URL(ROLE_HOME_PATH[token.role], request.url),
    );
    applySecurityHeaders(response.headers, { contentSecurityPolicy: csp });
    return response;
  }

  return continueWithSecurity(request, {
    contentSecurityPolicy: csp,
    requestHeaders,
  });
}

export const config = {
  matcher: [
    /*
     * Match all paths except Next.js static build assets, image optimisation
     * endpoints, and common static files. Page documents and API routes are
     * both covered so security headers are consistently applied.
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|map)$).*)",
  ],
};
