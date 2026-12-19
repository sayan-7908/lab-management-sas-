import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import { batchCreateSchema } from "@/lib/validations/admin";
import {
  createBatch,
  listBatches,
} from "@/server/services/admin/reference-data";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async () => apiSuccess(await listBatches()));

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(batchCreateSchema, await readJsonBody(request));
  return apiSuccess(
    await createBatch(input, adminServiceContext(request, context)),
    { status: 201 },
  );
});
