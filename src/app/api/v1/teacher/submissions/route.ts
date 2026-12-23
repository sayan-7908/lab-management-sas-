import { apiSuccess } from "@/server/api/handler";
import { withTeacherRead } from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { teacherSubmissionListQuerySchema } from "@/lib/validations/grading";
import { listTeacherSubmissions } from "@/server/services/grading/teacher-submissions";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (request, context) => {
  const query = parseSearchParams(
    teacherSubmissionListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listTeacherSubmissions(context.user.id, query);
  return apiSuccess(
    { lab: result.lab, items: result.items },
    { meta: { ...result.meta } },
  );
});
