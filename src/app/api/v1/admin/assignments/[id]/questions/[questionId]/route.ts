import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { readOptionalAssignmentAction } from "@/server/api/teaching-body";
import { assignmentQuestionUpdateSchema } from "@/lib/validations/teaching";
import {
  removeAdminAssignmentQuestion,
  updateAdminAssignmentQuestion,
} from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const PATCH = withAdminMutationParams<{
  id: string;
  questionId: string;
}>(
  async (request, context, params) => {
    const input = parseJsonBody(
      assignmentQuestionUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateAdminAssignmentQuestion(
        params.id,
        params.questionId,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);

export const DELETE = withAdminActionParams<{
  id: string;
  questionId: string;
}>(
  async (request, context, params) => {
    const input = await readOptionalAssignmentAction(request);
    return apiSuccess(
      await removeAdminAssignmentQuestion(
        params.id,
        params.questionId,
        input.overrideReason,
        adminServiceContext(request, context),
      ),
    );
  },
);
