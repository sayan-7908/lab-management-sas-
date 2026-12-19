import { apiSuccess } from "@/server/api/handler";
import { withAdminRead } from "@/server/api/admin-route";
import {
  auditLogListQuerySchema,
  parseSearchParams,
} from "@/lib/validations/admin";
import { listAuditLogs } from "@/server/services/admin/engagement";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request) => {
  const query = parseSearchParams(
    auditLogListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listAuditLogs(query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});
