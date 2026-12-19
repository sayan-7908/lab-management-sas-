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
import type { AdminServiceContext } from "@/server/services/admin/shared";

type AdminHandler = (
  request: NextRequest,
  context: AuthenticatedApiContext,
) => Promise<NextResponse>;

type RouteParams = Record<string, string>;

/** Builds the audit/service context from an authenticated admin request. */
export function adminServiceContext(
  request: NextRequest,
  context: AuthenticatedApiContext,
): AdminServiceContext {
  return {
    actorId: context.user.id,
    actorRole: context.user.role,
    ipAddress: getClientIp(request.headers),
    userAgent: getUserAgent(request.headers) ?? null,
    requestId: context.requestId,
  };
}

/** Super-admin-only read endpoint. */
export function withAdminRead(handler: AdminHandler) {
  return withAuthenticatedApi(handler, { roles: ["SUPER_ADMIN"] });
}

/** Super-admin-only mutation endpoint with CSRF and JSON content checks. */
export function withAdminMutation(handler: AdminHandler) {
  return withAuthenticatedApi(
    async (request, context) => {
      assertSameOrigin(request);
      assertJsonContentType(request);
      return handler(request, context);
    },
    { roles: ["SUPER_ADMIN"] },
  );
}

/** Super-admin-only mutation without a JSON body (for example DELETE). */
export function withAdminAction(handler: AdminHandler) {
  return withAuthenticatedApi(
    async (request, context) => {
      assertSameOrigin(request);
      return handler(request, context);
    },
    { roles: ["SUPER_ADMIN"] },
  );
}

export function withAdminActionParams<P extends RouteParams>(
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
    withAdminAction(async (req, ctx) => handler(req, ctx, await routeContext.params))(
      request,
    );
}

export function withAdminReadParams<P extends RouteParams>(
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
    withAdminRead(async (req, ctx) => handler(req, ctx, await routeContext.params))(
      request,
    );
}

export function withAdminMutationParams<P extends RouteParams>(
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
    withAdminMutation(async (req, ctx) =>
      handler(req, ctx, await routeContext.params),
    )(request);
}
