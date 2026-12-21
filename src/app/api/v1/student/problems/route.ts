import { apiSuccess } from "@/server/api/handler";
import { withStudentRead } from "@/server/api/student-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { studentProblemListQuerySchema } from "@/lib/validations/submissions";
import { listStudentProblems } from "@/server/services/student/workspace";

export const dynamic = "force-dynamic";

export const GET = withStudentRead(async (request, context) => {
  const query = parseSearchParams(
    studentProblemListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listStudentProblems(context.user.id, query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});
