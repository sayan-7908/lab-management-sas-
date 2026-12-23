import {
  apiSuccess,
  parseJsonBody,
  readOptionalJsonBody,
} from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { idParamSchema } from "@/lib/validations/admin";
import {
  gradeDetailQuerySchema,
  gradeFinalizeSchema,
} from "@/lib/validations/grading";
import { finalizeAdminGrade } from "@/server/services/grading/grades";

export const dynamic = "force-dynamic";

export const POST = withAdminMutationParams<{ studentId: string }>(
  async (request, context, params) => {
    const { id } = parseJsonBody(idParamSchema, { id: params.studentId });
    const query = parseSearchParams(
      gradeDetailQuerySchema,
      request.nextUrl.searchParams,
    );
    const rawBody = await readOptionalJsonBody(request);
    const input = parseJsonBody(gradeFinalizeSchema, rawBody ?? {});
    return apiSuccess(
      await finalizeAdminGrade(
        id,
        query.assignmentId,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
