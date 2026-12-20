import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { assignmentQuestionReorderSchema } from "@/lib/validations/teaching";
import { reorderAdminAssignmentQuestions } from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const PUT = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      assignmentQuestionReorderSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await reorderAdminAssignmentQuestions(
        params.id,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
