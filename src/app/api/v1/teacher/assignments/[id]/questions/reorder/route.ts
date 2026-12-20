import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { assignmentQuestionReorderSchema } from "@/lib/validations/teaching";
import { reorderTeacherAssignmentQuestions } from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const PUT = withTeacherMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      assignmentQuestionReorderSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await reorderTeacherAssignmentQuestions(
        context.user.id,
        params.id,
        input,
        teacherServiceContext(request, context),
      ),
    );
  },
);
