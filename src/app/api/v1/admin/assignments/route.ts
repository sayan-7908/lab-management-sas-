import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import { parseSearchParams } from "@/lib/validations/admin";
import {
  adminAssignmentCreateSchema,
  assignmentListQuerySchema,
} from "@/lib/validations/teaching";
import {
  createAdminAssignment,
  listAdminAssignments,
} from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request) => {
  const query = parseSearchParams(
    assignmentListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listAdminAssignments(query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(
    adminAssignmentCreateSchema,
    await readJsonBody(request),
  );
  return apiSuccess(
    await createAdminAssignment(input, adminServiceContext(request, context)),
    { status: 201 },
  );
});
