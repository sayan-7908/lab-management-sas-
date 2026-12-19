import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { idParamSchema, labBatchCreateSchema } from "@/lib/validations/admin";
import { addLabBatch } from "@/server/services/admin/labs";

export const dynamic = "force-dynamic";

export const POST = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(
      labBatchCreateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await addLabBatch(id, input, adminServiceContext(request, context)),
      { status: 201 },
    );
  },
);
