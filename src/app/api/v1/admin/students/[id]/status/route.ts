import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import {
  idParamSchema,
  userStatusUpdateSchema,
} from "@/lib/validations/admin";
import { updateStudentStatus } from "@/server/services/admin/people";

export const dynamic = "force-dynamic";

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(
      userStatusUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateStudentStatus(
        id,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
