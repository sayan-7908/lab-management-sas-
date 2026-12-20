import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherActionParams,
  withTeacherMutationParams,
  withTeacherReadParams,
} from "@/server/api/teacher-route";
import { assignmentUpdateSchema } from "@/lib/validations/teaching";
import {
  deleteTeacherAssignment,
  getTeacherAssignmentDetail,
  updateTeacherAssignment,
} from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const GET = withTeacherReadParams<{ id: string }>(
  async (_request, context, params) =>
    apiSuccess(
      await getTeacherAssignmentDetail(context.user.id, params.id),
    ),
);

export const PATCH = withTeacherMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      assignmentUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateTeacherAssignment(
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
      await deleteTeacherAssignment(
        context.user.id,
        params.id,
        teacherServiceContext(request, context),
      ),
    ),
);
