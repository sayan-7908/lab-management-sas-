import { apiSuccess } from "@/server/api/handler";
import { withUserActionParams } from "@/server/api/user-route";
import { markNotificationRead } from "@/server/services/notifications";

export const dynamic = "force-dynamic";

export const POST = withUserActionParams<{ id: string }>(
  async (_request, context, params) => {
    return apiSuccess(
      await markNotificationRead(context.user.id, params.id),
    );
  },
);
