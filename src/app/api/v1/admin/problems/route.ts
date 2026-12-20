import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import { parseSearchParams } from "@/lib/validations/admin";
import {
  problemCreateSchema,
  problemListQuerySchema,
} from "@/lib/validations/teaching";
import {
  createAdminProblem,
  listAdminProblems,
} from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request) => {
  const query = parseSearchParams(
    problemListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listAdminProblems(query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(
    problemCreateSchema,
    await readJsonBody(request),
  );
  return apiSuccess(
    await createAdminProblem(input, adminServiceContext(request, context)),
    { status: 201 },
  );
});
