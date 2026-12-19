import { getEnv } from "@/env";
import { AppError, ForbiddenError } from "@/server/api/errors";

type HeaderSource =
  | Headers
  | Record<string, string | string[] | undefined>
  | undefined;

export function normalizeHeaders(source: HeaderSource): Headers {
  const headers = new Headers();
  if (!source) return headers;

  if (source instanceof Headers) {
    source.forEach((value, key) => headers.set(key, value));
    return headers;
  }

  for (const [key, value] of Object.entries(source)) {
    if (Array.isArray(value)) {
      headers.set(key, value.join(","));
    } else if (typeof value === "string") {
      headers.set(key, value);
    }
  }
  return headers;
}

/**
 * Resolves the client IP. Forwarded headers are trusted only because the app is
 * expected to run behind a reverse proxy that overwrites them. Deployments
 * without a trusted proxy should ignore forwarded headers.
 */
export function getClientIp(source: HeaderSource): string {
  const headers = normalizeHeaders(source);
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("x-real-ip")?.trim() || "unknown";
}

export function getUserAgent(source: HeaderSource): string | undefined {
  const value = normalizeHeaders(source).get("user-agent")?.trim();
  return value ? value.slice(0, 500) : undefined;
}

/**
 * Defends custom mutating API routes against cross-site form/fetch CSRF.
 * Auth.js endpoints use their own built-in CSRF protection.
 */
export function assertSameOrigin(request: Request): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

  const originHeader = request.headers.get("origin");
  const refererHeader = request.headers.get("referer");
  let sourceOrigin: string | null = originHeader;

  if (!sourceOrigin && refererHeader) {
    try {
      sourceOrigin = new URL(refererHeader).origin;
    } catch {
      sourceOrigin = null;
    }
  }

  if (!sourceOrigin) {
    throw new ForbiddenError("Missing request origin.", "CSRF_ORIGIN_MISSING");
  }

  const allowedOrigins = new Set<string>();
  try {
    allowedOrigins.add(new URL(request.url).origin);
  } catch {
    // request.url can be relative in tests; ignore.
  }
  try {
    allowedOrigins.add(new URL(getEnv().NEXTAUTH_URL).origin);
  } catch {
    // Environment validation reports invalid URLs elsewhere.
  }

  if (!allowedOrigins.has(sourceOrigin)) {
    throw new ForbiddenError("Cross-site request blocked.", "CSRF_ORIGIN_MISMATCH");
  }
}

/** Custom mutating JSON APIs accept JSON bodies only. */
export function assertJsonContentType(request: Request): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    throw new AppError(
      415,
      "UNSUPPORTED_MEDIA_TYPE",
      "Content-Type must be application/json.",
    );
  }
}
