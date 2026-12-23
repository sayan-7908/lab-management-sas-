import { apiSuccess, parseJsonBody } from "@/server/api/handler";
import { withTeacherReadParams } from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { idParamSchema } from "@/lib/validations/admin";
import { teacherSubmissionDetailQuerySchema } from "@/lib/validations/grading";
import { getTeacherSubmissionDetail } from "@/server/services/grading/teacher-submissions";

export const dynamic = "force-dynamic";

export const GET = withTeacherReadParams<{ id: string }>(
  async (request, context, params) => {
    const { id } = parseJsonBody(idParamSchema, { id: params.id });
    const query = parseSearchParams(
      teacherSubmissionDetailQuerySchema,
      request.nextUrl.searchParams,
    );
    return apiSuccess(
      await getTeacherSubmissionDetail(context.user.id, id, query),
    );
  },
);
