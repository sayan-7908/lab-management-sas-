import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherActionParams,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { assignmentQuestionUpdateSchema } from "@/lib/validations/teaching";
import {
  removeTeacherAssignmentQuestion,
  updateTeacherAssignmentQuestion,
} from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const PATCH = withTeacherMutationParams<{
  id: string;
  questionId: string;
}>(
  async (request, context, params) => {
    const input = parseJsonBody(
      assignmentQuestionUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateTeacherAssignmentQuestion(
        context.user.id,
        params.id,
        params.questionId,
        input,
        teacherServiceContext(request, context),
      ),
    );
  },
);

export const DELETE = withTeacherActionParams<{
  id: string;
  questionId: string;
}>(
  async (request, context, params) =>
    apiSuccess(
      await removeTeacherAssignmentQuestion(
        context.user.id,
        params.id,
        params.questionId,
        teacherServiceContext(request, context),
      ),
    ),
);
