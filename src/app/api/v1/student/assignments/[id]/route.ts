import type { NextRequest, NextResponse } from "next/server";
import { apiSuccess, withAuthenticatedApi } from "@/server/api/handler";
import { getStudentAssignmentDetail } from "@/server/services/student/assignments";

export const dynamic = "force-dynamic";

export function GET(
  request: NextRequest,
  routeContext: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return withAuthenticatedApi(
    async (_req, context) => {
      const params = await routeContext.params;
      return apiSuccess(
        await getStudentAssignmentDetail(context.user.id, params.id),
      );
    },
    { roles: ["STUDENT"] },
  )(request);
}
