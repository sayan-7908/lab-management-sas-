import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import { adminServiceContext, withAdminMutation } from "@/server/api/admin-route";
import { leaderboardWeightsUpdateSchema } from "@/lib/validations/engagement";
import { updateLeaderboardWeights } from "@/server/services/leaderboards";

export const dynamic = "force-dynamic";

export const PUT = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(
    leaderboardWeightsUpdateSchema,
    await readJsonBody(request),
  );
  const result = await updateLeaderboardWeights(
    input,
    adminServiceContext(request, context),
  );
  return apiSuccess(result);
});
