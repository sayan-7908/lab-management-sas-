import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { testCaseCreateSchema } from "@/lib/validations/teaching";
import { createTeacherTestCase } from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const POST = withTeacherMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      testCaseCreateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await createTeacherTestCase(
        context.user.id,
        params.id,
        input,
        teacherServiceContext(request, context),
      ),
      { status: 201 },
    );
  },
);
