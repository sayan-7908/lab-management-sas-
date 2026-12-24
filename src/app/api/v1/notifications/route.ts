import { apiSuccess } from "@/server/api/handler";
import { withUserRead } from "@/server/api/user-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { notificationListQuerySchema } from "@/lib/validations/engagement";
import { listNotifications } from "@/server/services/notifications";

export const dynamic = "force-dynamic";

export const GET = withUserRead(async (request, context) => {
  const query = parseSearchParams(
    notificationListQuerySchema,
    request.nextUrl.searchParams,
  );
  return apiSuccess(await listNotifications(context.user.id, query));
});
