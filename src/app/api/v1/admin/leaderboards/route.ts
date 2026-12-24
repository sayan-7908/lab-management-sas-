import { apiSuccess } from "@/server/api/handler";
import { withAdminRead } from "@/server/api/admin-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { adminLeaderboardQuerySchema } from "@/lib/validations/engagement";
import { getAdminLeaderboard } from "@/server/services/leaderboards";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request) => {
  const query = parseSearchParams(
    adminLeaderboardQuerySchema,
    request.nextUrl.searchParams,
  );
  return apiSuccess(await getAdminLeaderboard(query));
});
