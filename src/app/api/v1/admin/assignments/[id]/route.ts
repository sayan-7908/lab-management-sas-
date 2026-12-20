import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
  withAdminMutationParams,
  withAdminReadParams,
} from "@/server/api/admin-route";
import { assignmentUpdateSchema } from "@/lib/validations/teaching";
import {
  deleteAdminAssignment,
  getAdminAssignmentDetail,
  updateAdminAssignment,
} from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const GET = withAdminReadParams<{ id: string }>(
  async (_request, _context, params) =>
    apiSuccess(await getAdminAssignmentDetail(params.id)),
);

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      assignmentUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateAdminAssignment(
        params.id,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);

export const DELETE = withAdminActionParams<{ id: string }>(
  async (request, context, params) =>
    apiSuccess(
      await deleteAdminAssignment(
        params.id,
        adminServiceContext(request, context),
      ),
    ),
);
