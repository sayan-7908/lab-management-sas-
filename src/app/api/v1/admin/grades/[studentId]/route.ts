import { apiSuccess, parseJsonBody } from "@/server/api/handler";
import { withAdminReadParams } from "@/server/api/admin-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { idParamSchema } from "@/lib/validations/admin";
import { gradeDetailQuerySchema } from "@/lib/validations/grading";
import { getAdminGradeDetail } from "@/server/services/grading/grades";

export const dynamic = "force-dynamic";

export const GET = withAdminReadParams<{ studentId: string }>(
  async (request, _context, params) => {
    const { id } = parseJsonBody(idParamSchema, { id: params.studentId });
    const query = parseSearchParams(
      gradeDetailQuerySchema,
      request.nextUrl.searchParams,
    );
    return apiSuccess(await getAdminGradeDetail(id, query.assignmentId));
  },
);
