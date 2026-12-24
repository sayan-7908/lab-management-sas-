import { apiSuccess } from "@/server/api/handler";
import { withUserRead } from "@/server/api/user-route";
import { getUnreadNotificationCount } from "@/server/services/notifications";

export const dynamic = "force-dynamic";

export const GET = withUserRead(async (_request, context) => {
  const unreadCount = await getUnreadNotificationCount(context.user.id);
  return apiSuccess({ unreadCount });
});
