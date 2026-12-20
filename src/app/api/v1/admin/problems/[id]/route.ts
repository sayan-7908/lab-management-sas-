import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
  withAdminMutationParams,
  withAdminReadParams,
} from "@/server/api/admin-route";
import { problemUpdateSchema } from "@/lib/validations/teaching";
import {
  deleteAdminProblem,
  getAdminProblemDetail,
  updateAdminProblem,
} from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const GET = withAdminReadParams<{ id: string }>(
  async (_request, _context, params) =>
    apiSuccess(await getAdminProblemDetail(params.id)),
);

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      problemUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateAdminProblem(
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
      await deleteAdminProblem(
        params.id,
        adminServiceContext(request, context),
      ),
    ),
);
