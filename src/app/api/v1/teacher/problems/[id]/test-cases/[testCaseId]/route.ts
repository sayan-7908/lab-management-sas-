import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherActionParams,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { testCaseUpdateSchema } from "@/lib/validations/teaching";
import {
  deleteTeacherTestCase,
  updateTeacherTestCase,
} from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const PATCH = withTeacherMutationParams<{
  id: string;
  testCaseId: string;
}>(
  async (request, context, params) => {
    const input = parseJsonBody(
      testCaseUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateTeacherTestCase(
        context.user.id,
        params.id,
        params.testCaseId,
        input,
        teacherServiceContext(request, context),
      ),
    );
  },
);

export const DELETE = withTeacherActionParams<{
  id: string;
  testCaseId: string;
}>(
  async (request, context, params) =>
    apiSuccess(
      await deleteTeacherTestCase(
        context.user.id,
        params.id,
        params.testCaseId,
        teacherServiceContext(request, context),
      ),
    ),
);
