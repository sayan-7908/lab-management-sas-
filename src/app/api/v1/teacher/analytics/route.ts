import { apiSuccess } from "@/server/api/handler";
import { withTeacherRead } from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { teacherAnalyticsQuerySchema } from "@/lib/validations/grading";
import { getTeacherAnalytics } from "@/server/services/grading/analytics";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (request, context) => {
  const query = parseSearchParams(
    teacherAnalyticsQuerySchema,
    request.nextUrl.searchParams,
  );
  return apiSuccess(await getTeacherAnalytics(context.user.id, query));
});
