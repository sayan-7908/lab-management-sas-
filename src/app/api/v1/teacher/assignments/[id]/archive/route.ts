import { apiSuccess } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherActionParams,
} from "@/server/api/teacher-route";
import { readOptionalAssignmentAction } from "@/server/api/teaching-body";
import { archiveTeacherAssignment } from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const POST = withTeacherActionParams<{ id: string }>(
  async (request, context, params) => {
    const input = await readOptionalAssignmentAction(request);
    return apiSuccess(
      await archiveTeacherAssignment(
        context.user.id,
        params.id,
        input,
        teacherServiceContext(request, context),
      ),
    );
  },
);
