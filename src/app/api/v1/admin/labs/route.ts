import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import {
  labCreateSchema,
  labListQuerySchema,
  parseSearchParams,
} from "@/lib/validations/admin";
import { createLab, listLabs } from "@/server/services/admin/labs";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request) => {
  const query = parseSearchParams(labListQuerySchema, request.nextUrl.searchParams);
  const result = await listLabs(query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(labCreateSchema, await readJsonBody(request));
  return apiSuccess(
    await createLab(input, adminServiceContext(request, context)),
    { status: 201 },
  );
});
