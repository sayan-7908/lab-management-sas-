import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { testCaseReorderSchema } from "@/lib/validations/teaching";
import { reorderTeacherTestCases } from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const PUT = withTeacherMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      testCaseReorderSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await reorderTeacherTestCases(
        context.user.id,
        params.id,
        input,
        teacherServiceContext(request, context),
      ),
    );
  },
);
