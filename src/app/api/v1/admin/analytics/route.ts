import { apiSuccess } from "@/server/api/handler";
import { withAdminRead } from "@/server/api/admin-route";
import { getAdminAnalytics } from "@/server/services/admin/analytics";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async () =>
  apiSuccess(await getAdminAnalytics()),
);
