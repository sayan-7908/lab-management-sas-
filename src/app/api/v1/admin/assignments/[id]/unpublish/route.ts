import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { assignmentUnpublishSchema } from "@/lib/validations/teaching";
import { unpublishAdminAssignment } from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const POST = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      assignmentUnpublishSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await unpublishAdminAssignment(
        params.id,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
