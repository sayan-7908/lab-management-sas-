import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { assignmentQuestionAddSchema } from "@/lib/validations/teaching";
import { addTeacherAssignmentQuestion } from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const POST = withTeacherMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      assignmentQuestionAddSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await addTeacherAssignmentQuestion(
        context.user.id,
        params.id,
        input,
        teacherServiceContext(request, context),
      ),
      { status: 201 },
    );
  },
);
