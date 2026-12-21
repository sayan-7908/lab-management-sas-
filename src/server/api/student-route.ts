import type { NextRequest, NextResponse } from "next/server";
import {
  withAuthenticatedApi,
  type AuthenticatedApiContext,
} from "@/server/api/handler";
import {
  assertJsonContentType,
  assertSameOrigin,
} from "@/server/api/request";

type StudentHandler = (
  request: NextRequest,
  context: AuthenticatedApiContext,
) => Promise<NextResponse>;

type RouteParams = Record<string, string>;

/** Student-only read endpoint. */
export function withStudentRead(handler: StudentHandler) {
  return withAuthenticatedApi(handler, { roles: ["STUDENT"] });
}

/** Student-only mutation endpoint with CSRF and JSON content checks. */
export function withStudentMutation(handler: StudentHandler) {
  return withAuthenticatedApi(
    async (request, context) => {
      assertSameOrigin(request);
      assertJsonContentType(request);
      return handler(request, context);
    },
    { roles: ["STUDENT"] },
  );
}

/** Student-only mutation without a JSON body (for example DELETE). */
export function withStudentAction(handler: StudentHandler) {
  return withAuthenticatedApi(
    async (request, context) => {
      assertSameOrigin(request);
      return handler(request, context);
    },
    { roles: ["STUDENT"] },
  );
}

export function withStudentReadParams<P extends RouteParams>(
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
    withStudentRead(async (req, ctx) =>
      handler(req, ctx, await routeContext.params),
    )(request);
}

export function withStudentMutationParams<P extends RouteParams>(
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
    withStudentMutation(async (req, ctx) =>
      handler(req, ctx, await routeContext.params),
    )(request);
}

export function withStudentActionParams<P extends RouteParams>(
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
    withStudentAction(async (req, ctx) =>
      handler(req, ctx, await routeContext.params),
    )(request);
}
