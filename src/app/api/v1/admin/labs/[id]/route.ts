import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import { NotFoundError } from "@/server/api/errors";
import {
  adminServiceContext,
  withAdminMutationParams,
  withAdminReadParams,
} from "@/server/api/admin-route";
import { idParamSchema, labUpdateSchema } from "@/lib/validations/admin";
import { getLabDetail, updateLab } from "@/server/services/admin/labs";

export const dynamic = "force-dynamic";

export const GET = withAdminReadParams<{ id: string }>(
  async (_request, _context, params) => {
    const { id } = idParamSchema.parse(params);
    const lab = await getLabDetail(id);
    if (!lab) throw new NotFoundError("Lab not found.");
    return apiSuccess(lab);
  },
);

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(labUpdateSchema, await readJsonBody(request));
    return apiSuccess(
      await updateLab(id, input, adminServiceContext(request, context)),
    );
  },
);
