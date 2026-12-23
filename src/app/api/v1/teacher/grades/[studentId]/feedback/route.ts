import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { idParamSchema } from "@/lib/validations/admin";
import {
  gradeDetailQuerySchema,
  gradeFeedbackUpdateSchema,
} from "@/lib/validations/grading";
import { updateTeacherGradeFeedback } from "@/server/services/grading/grades";

export const dynamic = "force-dynamic";

export const POST = withTeacherMutationParams<{ studentId: string }>(
  async (request, context, params) => {
    const { id } = parseJsonBody(idParamSchema, { id: params.studentId });
    const query = parseSearchParams(
      gradeDetailQuerySchema,
      request.nextUrl.searchParams,
    );
    const input = parseJsonBody(
      gradeFeedbackUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateTeacherGradeFeedback(
        context.user.id,
        id,
        query.assignmentId,
        input,
        teacherServiceContext(request, context),
      ),
    );
  },
);
