import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import {
  idParamSchema,
  labTeacherAssignSchema,
} from "@/lib/validations/admin";
import { assignLabTeacher } from "@/server/services/admin/labs";

export const dynamic = "force-dynamic";

export const PUT = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(
      labTeacherAssignSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await assignLabTeacher(
        id,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
