import { apiSuccess } from "@/server/api/handler";
import { withTeacherRead } from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { teacherLeaderboardQuerySchema } from "@/lib/validations/engagement";
import { getTeacherLeaderboard } from "@/server/services/leaderboards";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (request, context) => {
  const query = parseSearchParams(
    teacherLeaderboardQuerySchema,
    request.nextUrl.searchParams,
  );
  return apiSuccess(await getTeacherLeaderboard(context.user.id, query));
});
