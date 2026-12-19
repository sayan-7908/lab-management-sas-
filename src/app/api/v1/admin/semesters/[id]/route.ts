import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { idParamSchema, semesterUpdateSchema } from "@/lib/validations/admin";
import {
  deleteSemester,
  updateSemester,
} from "@/server/services/admin/reference-data";

export const dynamic = "force-dynamic";

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(semesterUpdateSchema, await readJsonBody(request));
    return apiSuccess(
      await updateSemester(id, input, adminServiceContext(request, context)),
    );
  },
);

export const DELETE = withAdminActionParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    return apiSuccess(
      await deleteSemester(id, adminServiceContext(request, context)),
    );
  },
);
