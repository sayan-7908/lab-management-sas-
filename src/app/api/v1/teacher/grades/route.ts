import { apiSuccess } from "@/server/api/handler";
import { withTeacherRead } from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { gradebookQuerySchema } from "@/lib/validations/grading";
import { getTeacherGradebook } from "@/server/services/grading/grades";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (request, context) => {
  const query = parseSearchParams(
    gradebookQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await getTeacherGradebook(context.user.id, query);
  return apiSuccess(
    {
      lab: result.lab,
      assignment: result.assignment,
      assignments: result.assignments,
      batches: result.batches,
      items: result.items,
    },
    { meta: { ...result.meta } },
  );
});
