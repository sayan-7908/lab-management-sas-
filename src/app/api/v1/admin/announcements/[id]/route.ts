import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import {
  announcementUpdateSchema,
  idParamSchema,
} from "@/lib/validations/admin";
import {
  deleteAnnouncement,
  updateAnnouncement,
} from "@/server/services/admin/engagement";

export const dynamic = "force-dynamic";

export const PATCH = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = idParamSchema.parse(params);
    const input = parseJsonBody(
      announcementUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateAnnouncement(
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
      await deleteAnnouncement(id, adminServiceContext(request, context)),
    );
  },
);
