import { apiSuccess, parseJsonBody } from "@/server/api/handler";
import { withStudentReadParams } from "@/server/api/student-route";
import { idParamSchema } from "@/lib/validations/admin";
import { getStudentGradeDetail } from "@/server/services/grading/student-grades";

export const dynamic = "force-dynamic";

export const GET = withStudentReadParams<{ assignmentId: string }>(
  async (_request, context, params) => {
    const { id } = parseJsonBody(idParamSchema, { id: params.assignmentId });
    return apiSuccess(await getStudentGradeDetail(context.user.id, id));
  },
);
