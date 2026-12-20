import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import {
  AppError,
  BadRequestError,
  ForbiddenError,
  RateLimitError,
  UnauthorizedError,
  ValidationError,
} from "@/server/api/errors";
import type { AppRole } from "@/lib/auth/roles";
import { loadCurrentUser, type SessionUser } from "@/server/auth/session";
import { logger } from "@/server/observability/logger";

export const PRIVATE_NO_STORE = "private, no-store, max-age=0";

export interface ApiContext {
  requestId: string;
}

export interface AuthenticatedApiContext extends ApiContext {
  user: SessionUser;
}

type RouteHandler = (request: NextRequest, context: ApiContext) => Promise<NextResponse>;
type AuthenticatedRouteHandler = (
  request: NextRequest,
  context: AuthenticatedApiContext,
) => Promise<NextResponse>;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function resolveRequestId(request: NextRequest): string {
  const incoming = request.headers.get("x-request-id");
  if (incoming && REQUEST_ID_PATTERN.test(incoming)) return incoming;
  return randomUUID();
}

export function apiSuccess<T>(
  data: T,
  options?: { status?: number; meta?: Record<string, unknown> },
): NextResponse {
  return NextResponse.json(
    options?.meta ? { data, meta: options.meta } : { data },
    {
      status: options?.status ?? 200,
      headers: { "Cache-Control": PRIVATE_NO_STORE, "X-Content-Type-Options": "nosniff" },
    },
  );
}

function validationDetails(error: ZodError): unknown {
  return error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

export function errorResponse(error: unknown, requestId: string): NextResponse {
  let statusCode = 500;
  let code = "INTERNAL_ERROR";
  let message = "An unexpected error occurred. Please try again.";
  let details: unknown;
  let retryAfterSeconds: number | undefined;

  if (error instanceof AppError) {
    statusCode = error.statusCode;
    code = error.code;
    message = error.expose ? error.message : "Request failed.";
    details = error.details;
    if (error instanceof RateLimitError) {
      retryAfterSeconds = (details as { retryAfterSeconds?: number } | undefined)
        ?.retryAfterSeconds;
    }
  } else if (error instanceof ZodError) {
    statusCode = 422;
    code = "VALIDATION_ERROR";
    message = "Validation failed.";
    details = validationDetails(error);
  } else {
    logger.error("api.unhandled_error", { requestId, error });
  }

  const headers: Record<string, string> = {
    "Cache-Control": PRIVATE_NO_STORE,
    "X-Content-Type-Options": "nosniff",
    "X-Request-Id": requestId,
  };
  if (retryAfterSeconds) headers["Retry-After"] = String(retryAfterSeconds);

  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
      requestId,
    },
    { status: statusCode, headers },
  );
}

/**
 * Wraps a public or self-authenticated route handler with request IDs, error
 * envelopes, no-store headers, and structured failure logging.
 */
export function withApi(handler: RouteHandler) {
  return async (request: NextRequest): Promise<NextResponse> => {
    const requestId = resolveRequestId(request);
    const startedAt = Date.now();

    try {
      const response = await handler(request, { requestId });
      response.headers.set("X-Request-Id", requestId);
      response.headers.set("Cache-Control", PRIVATE_NO_STORE);
      return response;
    } catch (error) {
      const response = errorResponse(error, requestId);
      if (response.status >= 500) {
        logger.error("api.request_failed", {
          requestId,
          method: request.method,
          path: request.nextUrl.pathname,
          durationMs: Date.now() - startedAt,
          error,
        });
      }
      return response;
    }
  };
}

/**
 * Requires an authenticated, active user whose session version matches the
 * database. By default, users who must change their password are blocked.
 */
export function withAuthenticatedApi(
  handler: AuthenticatedRouteHandler,
  options: { allowPasswordChangeRequired?: boolean; roles?: AppRole[] } = {},
) {
  return withApi(async (request, context) => {
    const user = await loadCurrentUser();
    if (!user) throw new UnauthorizedError();

    if (options.roles && !options.roles.includes(user.role)) {
      throw new ForbiddenError();
    }

    if (user.mustChangePassword && !options.allowPasswordChangeRequired) {
      throw new AppError(
        403,
        "PASSWORD_CHANGE_REQUIRED",
        "You must change your password before continuing.",
      );
    }

    return handler(request, { ...context, user });
  });
}

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new BadRequestError("Request body must be valid JSON.");
  }
}

/** Reads an optional JSON body; returns undefined for an empty request body. */
export async function readOptionalJsonBody(
  request: Request,
): Promise<unknown | undefined> {
  const text = await request.text();
  if (text.trim().length === 0) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new BadRequestError("Request body must be valid JSON.");
  }
}

export function parseJsonBody<T>(
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false; error: ZodError } },
  body: unknown,
): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ValidationError("Validation failed.", validationDetails(result.error));
  }
  return result.data;
}
