import { apiSuccess } from "@/server/api/handler";
import { withTeacherRead } from "@/server/api/teacher-route";
import { getTeacherSubmissionFilterOptions } from "@/server/services/grading/teacher-submissions";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (_request, context) => {
  return apiSuccess(await getTeacherSubmissionFilterOptions(context.user.id));
});
