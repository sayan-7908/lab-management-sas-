import { z } from "zod";
import { apiSuccess } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
} from "@/server/api/admin-route";
import {
  labBatchLookupQuerySchema,
  parseSearchParams,
} from "@/lib/validations/admin";
import { removeLabBatch } from "@/server/services/admin/labs";

export const dynamic = "force-dynamic";

const paramsSchema = z.object({
  id: z.uuid(),
  batchId: z.uuid(),
});

export const DELETE = withAdminActionParams<{ id: string; batchId: string }>(
  async (request, context, params) => {
    const parsed = paramsSchema.parse(params);
    const { academicSessionId } = parseSearchParams(
      labBatchLookupQuerySchema,
      request.nextUrl.searchParams,
    );
    return apiSuccess(
      await removeLabBatch(
        parsed.id,
        parsed.batchId,
        academicSessionId,
        adminServiceContext(request, context),
      ),
    );
  },
);
