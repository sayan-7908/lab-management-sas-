import { apiSuccess } from "@/server/api/handler";
import { withStudentRead } from "@/server/api/student-route";
import { getStudentDashboardOverview } from "@/server/services/student/workspace";

export const dynamic = "force-dynamic";

export const GET = withStudentRead(async (_request, context) => {
  return apiSuccess(await getStudentDashboardOverview(context.user.id));
});
