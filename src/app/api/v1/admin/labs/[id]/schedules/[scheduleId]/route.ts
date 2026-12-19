import { z } from "zod";
import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { labScheduleUpdateSchema } from "@/lib/validations/admin";
import {
  deleteLabSchedule,
  updateLabSchedule,
} from "@/server/services/admin/labs";

export const dynamic = "force-dynamic";

const paramsSchema = z.object({
  id: z.uuid(),
  scheduleId: z.uuid(),
});

export const PATCH = withAdminMutationParams<{
  id: string;
  scheduleId: string;
}>(
  async (request, context, params) => {
    const parsed = paramsSchema.parse(params);
    const input = parseJsonBody(
      labScheduleUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateLabSchedule(
        parsed.id,
        parsed.scheduleId,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);

export const DELETE = withAdminActionParams<{
  id: string;
  scheduleId: string;
}>(
  async (request, context, params) => {
    const parsed = paramsSchema.parse(params);
    return apiSuccess(
      await deleteLabSchedule(
        parsed.id,
        parsed.scheduleId,
        adminServiceContext(request, context),
      ),
    );
  },
);
