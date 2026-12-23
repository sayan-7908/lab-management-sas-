import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { idParamSchema } from "@/lib/validations/admin";
import {
  gradeDetailQuerySchema,
  gradeFeedbackUpdateSchema,
} from "@/lib/validations/grading";
import { updateAdminGradeFeedback } from "@/server/services/grading/grades";

export const dynamic = "force-dynamic";

export const POST = withAdminMutationParams<{ studentId: string }>(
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
      await updateAdminGradeFeedback(
        id,
        query.assignmentId,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
