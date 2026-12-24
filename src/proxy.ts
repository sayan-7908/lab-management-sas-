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

const PRIVATE_NO_STORE = "private, no-store, max-age=0";
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function resolveRequestId(request: NextRequest): string {
  const incoming = request.headers.get("x-request-id");
  if (incoming && REQUEST_ID_PATTERN.test(incoming)) return incoming;
  return crypto.randomUUID();
}

function apiError(
  request: NextRequest,
  status: number,
  code: string,
  message: string,
): NextResponse {
  const requestId = resolveRequestId(request);
  return NextResponse.json(
    { error: { code, message }, requestId },
    {
      status,
      headers: {
        "Cache-Control": PRIVATE_NO_STORE,
        "X-Content-Type-Options": "nosniff",
        "X-Request-Id": requestId,
      },
    },
  );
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
 * Optimistic route guard. It redirects unauthenticated browser requests and
 * rejects obviously unauthorized API requests without touching the database.
 * The real security boundary is the server-side data-access layer, which
 * re-checks status, role, and sessionVersion against PostgreSQL per request.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Auth.js endpoints and the public health check manage their own responses.
  if (isAuthInfrastructurePath(pathname) || isPublicApiPath(pathname)) {
    return NextResponse.next();
  }

  if (isApiPath(pathname)) {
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

    return NextResponse.next();
  }

  // The root and login pages perform full database-backed checks themselves.
  // Letting /login through avoids redirect loops for stale/revoked tokens.
  if (pathname === "/" || pathname === "/login") {
    return NextResponse.next();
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
    return NextResponse.redirect(loginUrl);
  }

  const requiredRole = getRoleForPath(pathname);
  if (requiredRole && token.role !== requiredRole) {
    return NextResponse.redirect(
      new URL(ROLE_HOME_PATH[token.role], request.url),
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/change-password",
    "/admin",
    "/admin/:path*",
    "/teacher",
    "/teacher/:path*",
    "/student",
    "/student/:path*",
    "/notifications",
    "/search",
    "/api/v1/:path*",
  ],
};
