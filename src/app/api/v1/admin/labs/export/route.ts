import { csvResponse } from "@/server/api/csv";
import {
  adminServiceContext,
  withAdminRead,
} from "@/server/api/admin-route";
import {
  exportLabsQuerySchema,
  parseSearchParams,
} from "@/lib/validations/admin";
import { exportLabsCsv } from "@/server/services/admin/exports";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request, context) => {
  const query = parseSearchParams(
    exportLabsQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await exportLabsCsv(
    query,
    adminServiceContext(request, context),
  );
  return csvResponse(result);
});
