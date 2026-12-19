import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import {
  idParamSchema,
  labScheduleCreateSchema,
} from "@/lib/validations/admin";
import { createLabSchedule } from "@/server/services/admin/labs";

export const dynamic = "force-dynamic";

export const POST = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(
      labScheduleCreateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await createLabSchedule(id, input, adminServiceContext(request, context)),
      { status: 201 },
    );
  },
);
