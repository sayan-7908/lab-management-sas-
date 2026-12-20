import { apiSuccess } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
} from "@/server/api/admin-route";
import { readOptionalAssignmentAction } from "@/server/api/teaching-body";
import { archiveAdminAssignment } from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const POST = withAdminActionParams<{ id: string }>(
  async (request, context, params) => {
    const input = await readOptionalAssignmentAction(request);
    return apiSuccess(
      await archiveAdminAssignment(
        params.id,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
