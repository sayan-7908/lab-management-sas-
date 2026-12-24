import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import { adminServiceContext, withAdminMutation } from "@/server/api/admin-route";
import { leaderboardRebuildSchema } from "@/lib/validations/engagement";
import { rebuildLeaderboardsAsAdmin } from "@/server/services/leaderboards";

export const dynamic = "force-dynamic";

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(
    leaderboardRebuildSchema,
    await readJsonBody(request),
  );
  const summary = await rebuildLeaderboardsAsAdmin(
    input,
    adminServiceContext(request, context),
  );
  return apiSuccess(summary);
});
