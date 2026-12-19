import { csvResponse } from "@/server/api/csv";
import {
  adminServiceContext,
  withAdminRead,
} from "@/server/api/admin-route";
import {
  exportPeopleQuerySchema,
  parseSearchParams,
} from "@/lib/validations/admin";
import { exportTeachersCsv } from "@/server/services/admin/exports";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request, context) => {
  const query = parseSearchParams(
    exportPeopleQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await exportTeachersCsv(
    query,
    adminServiceContext(request, context),
  );
  return csvResponse(result);
});
