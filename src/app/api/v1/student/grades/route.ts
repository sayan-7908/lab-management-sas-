import { apiSuccess } from "@/server/api/handler";
import { withStudentRead } from "@/server/api/student-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { studentGradeListQuerySchema } from "@/lib/validations/grading";
import { listStudentGrades } from "@/server/services/grading/student-grades";

export const dynamic = "force-dynamic";

export const GET = withStudentRead(async (request, context) => {
  const query = parseSearchParams(
    studentGradeListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listStudentGrades(context.user.id, query);
  return apiSuccess(
    { student: result.student, items: result.items },
    { meta: { ...result.meta } },
  );
});
