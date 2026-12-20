import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { problemStatusActionSchema } from "@/lib/validations/teaching";
import { setTeacherProblemStatus } from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const POST = withTeacherMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      problemStatusActionSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await setTeacherProblemStatus(
        context.user.id,
        params.id,
        input,
        teacherServiceContext(request, context),
      ),
    );
  },
);
