import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { assignmentQuestionAddSchema } from "@/lib/validations/teaching";
import { addAdminAssignmentQuestion } from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const POST = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      assignmentQuestionAddSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await addAdminAssignmentQuestion(
        params.id,
        input,
        adminServiceContext(request, context),
      ),
      { status: 201 },
    );
  },
);
