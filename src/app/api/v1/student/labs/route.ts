import { apiSuccess } from "@/server/api/handler";
import { withStudentRead } from "@/server/api/student-route";
import { getStudentLabs } from "@/server/services/student/workspace";

export const dynamic = "force-dynamic";

export const GET = withStudentRead(async (_request, context) => {
  const result = await getStudentLabs(context.user.id);
  return apiSuccess(result.labs, {
    meta: { studentId: result.student.studentId },
  });
});
