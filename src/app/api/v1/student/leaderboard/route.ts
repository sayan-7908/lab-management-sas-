import { apiSuccess } from "@/server/api/handler";
import { withStudentRead } from "@/server/api/student-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { studentLeaderboardQuerySchema } from "@/lib/validations/engagement";
import { getStudentLeaderboard } from "@/server/services/leaderboards";

export const dynamic = "force-dynamic";

export const GET = withStudentRead(async (request, context) => {
  const query = parseSearchParams(
    studentLeaderboardQuerySchema,
    request.nextUrl.searchParams,
  );
  return apiSuccess(await getStudentLeaderboard(context.user.id, query));
});
