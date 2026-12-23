import { apiSuccess, parseJsonBody } from "@/server/api/handler";
import { withTeacherReadParams } from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { idParamSchema } from "@/lib/validations/admin";
import { gradeDetailQuerySchema } from "@/lib/validations/grading";
import { getTeacherGradeDetail } from "@/server/services/grading/grades";

export const dynamic = "force-dynamic";

export const GET = withTeacherReadParams<{ studentId: string }>(
  async (request, context, params) => {
    const { id } = parseJsonBody(idParamSchema, { id: params.studentId });
    const query = parseSearchParams(
      gradeDetailQuerySchema,
      request.nextUrl.searchParams,
    );
    return apiSuccess(
      await getTeacherGradeDetail(context.user.id, id, query.assignmentId),
    );
  },
);
