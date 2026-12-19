import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { courseUpdateSchema, idParamSchema } from "@/lib/validations/admin";
import {
  deleteCourse,
  updateCourse,
} from "@/server/services/admin/reference-data";

export const dynamic = "force-dynamic";

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(courseUpdateSchema, await readJsonBody(request));
    return apiSuccess(
      await updateCourse(id, input, adminServiceContext(request, context)),
    );
  },
);

export const DELETE = withAdminActionParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    return apiSuccess(
      await deleteCourse(id, adminServiceContext(request, context)),
    );
  },
);
