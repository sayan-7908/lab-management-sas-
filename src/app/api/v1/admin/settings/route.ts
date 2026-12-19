import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import { settingsUpdateSchema } from "@/lib/validations/admin";
import {
  getSystemSettings,
  updateSystemSettings,
} from "@/server/services/admin/engagement";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async () =>
  apiSuccess(await getSystemSettings()),
);

export const PUT = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(settingsUpdateSchema, await readJsonBody(request));
  return apiSuccess(
    await updateSystemSettings(input, adminServiceContext(request, context)),
  );
});
