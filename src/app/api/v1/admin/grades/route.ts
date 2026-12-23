import { apiSuccess } from "@/server/api/handler";
import { withAdminRead } from "@/server/api/admin-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { adminGradeListQuerySchema } from "@/lib/validations/grading";
import { listAdminGrades } from "@/server/services/grading/grades";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request) => {
  const query = parseSearchParams(
    adminGradeListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listAdminGrades(query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});
