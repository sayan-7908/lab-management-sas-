import type { NextRequest, NextResponse } from "next/server";
import {
  withAuthenticatedApi,
  type AuthenticatedApiContext,
} from "@/server/api/handler";
import {
  assertJsonContentType,
  assertSameOrigin,
} from "@/server/api/request";

type UserHandler = (
  request: NextRequest,
  context: AuthenticatedApiContext,
) => Promise<NextResponse>;

type RouteParams = Record<string, string>;

/** Any authenticated active user read endpoint. */
export function withUserRead(handler: UserHandler) {
  return withAuthenticatedApi(handler);
}

/** Any authenticated active user mutation without a JSON body (POST/DELETE). */
export function withUserAction(handler: UserHandler) {
  return withAuthenticatedApi(
    async (request, context) => {
      assertSameOrigin(request);
      return handler(request, context);
    },
  );
}

/** Any authenticated active user mutation with CSRF and JSON content checks. */
export function withUserMutation(handler: UserHandler) {
  return withAuthenticatedApi(
    async (request, context) => {
      assertSameOrigin(request);
      assertJsonContentType(request);
      return handler(request, context);
    },
  );
}

export function withUserReadParams<P extends RouteParams>(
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
    withUserRead(async (req, ctx) => handler(req, ctx, await routeContext.params))(
      request,
    );
}

export function withUserActionParams<P extends RouteParams>(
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
    withUserAction(async (req, ctx) =>
      handler(req, ctx, await routeContext.params),
    )(request);
}

export function withUserMutationParams<P extends RouteParams>(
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
    withUserMutation(async (req, ctx) =>
      handler(req, ctx, await routeContext.params),
    )(request);
}
