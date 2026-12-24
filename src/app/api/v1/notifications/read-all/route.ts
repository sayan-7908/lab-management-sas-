import { apiSuccess } from "@/server/api/handler";
import { withUserAction } from "@/server/api/user-route";
import { markAllNotificationsRead } from "@/server/services/notifications";

export const dynamic = "force-dynamic";

export const POST = withUserAction(async (_request, context) => {
  return apiSuccess(await markAllNotificationsRead(context.user.id));
});
