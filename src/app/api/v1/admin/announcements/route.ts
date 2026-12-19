import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import {
  announcementCreateSchema,
  announcementListQuerySchema,
  parseSearchParams,
} from "@/lib/validations/admin";
import {
  createAnnouncement,
  listAnnouncements,
} from "@/server/services/admin/engagement";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request) => {
  const query = parseSearchParams(
    announcementListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listAnnouncements(query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(
    announcementCreateSchema,
    await readJsonBody(request),
  );
  return apiSuccess(
    await createAnnouncement(
      input,
      adminServiceContext(request, context),
    ),
    { status: 201 },
  );
});
