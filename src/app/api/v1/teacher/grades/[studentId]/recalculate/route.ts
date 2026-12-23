import { apiSuccess, parseJsonBody, readOptionalJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { idParamSchema } from "@/lib/validations/admin";
import {
  gradeDetailQuerySchema,
  gradeRecalculateSchema,
} from "@/lib/validations/grading";
import { recalculateTeacherGrade } from "@/server/services/grading/grades";

export const dynamic = "force-dynamic";

export const POST = withTeacherMutationParams<{ studentId: string }>(
  async (request, context, params) => {
    const { id } = parseJsonBody(idParamSchema, { id: params.studentId });
    const query = parseSearchParams(
      gradeDetailQuerySchema,
      request.nextUrl.searchParams,
    );
    const rawBody = await readOptionalJsonBody(request);
    parseJsonBody(gradeRecalculateSchema, rawBody ?? {});
    return apiSuccess(
      await recalculateTeacherGrade(
        context.user.id,
        id,
        query.assignmentId,
        teacherServiceContext(request, context),
      ),
    );
  },
);
