import { apiSuccess } from "@/server/api/handler";
import { withUserRead } from "@/server/api/user-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { searchQuerySchema } from "@/lib/validations/engagement";
import { globalSearch } from "@/server/services/search";

export const dynamic = "force-dynamic";

export const GET = withUserRead(async (request, context) => {
  const query = parseSearchParams(
    searchQuerySchema,
    request.nextUrl.searchParams,
  );
  return apiSuccess(
    await globalSearch(
      context.user.id,
      context.user.role,
      query.q,
      query.limit,
    ),
  );
});
