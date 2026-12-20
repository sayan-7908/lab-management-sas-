import type { NextRequest, NextResponse } from "next/server";
import {
  withAuthenticatedApi,
  type AuthenticatedApiContext,
} from "@/server/api/handler";
import {
  assertJsonContentType,
  assertSameOrigin,
  getClientIp,
  getUserAgent,
} from "@/server/api/request";
import type { TeachingServiceContext } from "@/server/services/teaching/shared";

type TeacherHandler = (
  request: NextRequest,
  context: AuthenticatedApiContext,
) => Promise<NextResponse>;

type RouteParams = Record<string, string>;

/** Builds the audit/service context from an authenticated teacher request. */
export function teacherServiceContext(
  request: NextRequest,
  context: AuthenticatedApiContext,
): TeachingServiceContext {
  return {
    actorId: context.user.id,
    actorRole: context.user.role,
    ipAddress: getClientIp(request.headers),
    userAgent: getUserAgent(request.headers) ?? null,
    requestId: context.requestId,
  };
}

/** Teacher-only read endpoint. */
export function withTeacherRead(handler: TeacherHandler) {
  return withAuthenticatedApi(handler, { roles: ["TEACHER"] });
}

/** Teacher-only mutation endpoint with CSRF and JSON content checks. */
export function withTeacherMutation(handler: TeacherHandler) {
  return withAuthenticatedApi(
    async (request, context) => {
      assertSameOrigin(request);
      assertJsonContentType(request);
      return handler(request, context);
    },
    { roles: ["TEACHER"] },
  );
}

/** Teacher-only mutation without a JSON body (for example DELETE). */
export function withTeacherAction(handler: TeacherHandler) {
  return withAuthenticatedApi(
    async (request, context) => {
      assertSameOrigin(request);
      return handler(request, context);
    },
    { roles: ["TEACHER"] },
  );
}

export function withTeacherReadParams<P extends RouteParams>(
  handler: (
    request: NextRequest,
    context: AuthenticatedApiContext,
    params: P,
  ) => Promise<NextResponse>,
) {
  return (
    request: NextRequest,
    routeContext: { params: Promise<P> },
  ): Promise<NextResponse> =>
    withTeacherRead(async (req, ctx) =>
      handler(req, ctx, await routeContext.params),
    )(request);
}

export function withTeacherMutationParams<P extends RouteParams>(
  handler: (
    request: NextRequest,
    context: AuthenticatedApiContext,
    params: P,
  ) => Promise<NextResponse>,
) {
  return (
    request: NextRequest,
    routeContext: { params: Promise<P> },
  ): Promise<NextResponse> =>
    withTeacherMutation(async (req, ctx) =>
      handler(req, ctx, await routeContext.params),
    )(request);
}

export function withTeacherActionParams<P extends RouteParams>(
  handler: (
    request: NextRequest,
    context: AuthenticatedApiContext,
    params: P,
  ) => Promise<NextResponse>,
) {
  return (
    request: NextRequest,
    routeContext: { params: Promise<P> },
  ): Promise<NextResponse> =>
    withTeacherAction(async (req, ctx) =>
      handler(req, ctx, await routeContext.params),
    )(request);
}
