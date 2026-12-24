import { csvResponse } from "@/server/api/csv";
import { pdfResponse } from "@/server/api/pdf";
import { adminServiceContext, withAdminRead } from "@/server/api/admin-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { adminReportQuerySchema } from "@/lib/validations/engagement";
import { exportAdminReport } from "@/server/services/admin/reports";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request, context) => {
  const query = parseSearchParams(
    adminReportQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await exportAdminReport(
    query,
    adminServiceContext(request, context),
    context.user.name,
  );
  return result.format === "csv" ? csvResponse(result) : pdfResponse(result);
});
