import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherActionParams,
  withTeacherMutationParams,
  withTeacherReadParams,
} from "@/server/api/teacher-route";
import { problemUpdateSchema } from "@/lib/validations/teaching";
import {
  deleteTeacherProblem,
  getTeacherProblemDetail,
  updateTeacherProblem,
} from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const GET = withTeacherReadParams<{ id: string }>(
  async (_request, context, params) =>
    apiSuccess(await getTeacherProblemDetail(context.user.id, params.id)),
);

export const PATCH = withTeacherMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      problemUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateTeacherProblem(
        context.user.id,
        params.id,
        input,
        teacherServiceContext(request, context),
      ),
    );
  },
);

export const DELETE = withTeacherActionParams<{ id: string }>(
  async (request, context, params) =>
    apiSuccess(
      await deleteTeacherProblem(
        context.user.id,
        params.id,
        teacherServiceContext(request, context),
      ),
    ),
);
