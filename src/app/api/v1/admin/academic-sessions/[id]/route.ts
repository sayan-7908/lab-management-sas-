import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import {
  academicSessionUpdateSchema,
  idParamSchema,
} from "@/lib/validations/admin";
import {
  deleteAcademicSession,
  updateAcademicSession,
} from "@/server/services/admin/reference-data";

export const dynamic = "force-dynamic";

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(
      academicSessionUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateAcademicSession(
        id,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);

export const DELETE = withAdminActionParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    return apiSuccess(
      await deleteAcademicSession(id, adminServiceContext(request, context)),
    );
  },
);
