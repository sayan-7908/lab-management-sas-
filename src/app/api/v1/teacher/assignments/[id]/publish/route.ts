import { apiSuccess } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherActionParams,
} from "@/server/api/teacher-route";
import { publishTeacherAssignment } from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const POST = withTeacherActionParams<{ id: string }>(
  async (request, context, params) =>
    apiSuccess(
      await publishTeacherAssignment(
        context.user.id,
        params.id,
        teacherServiceContext(request, context),
      ),
    ),
);
