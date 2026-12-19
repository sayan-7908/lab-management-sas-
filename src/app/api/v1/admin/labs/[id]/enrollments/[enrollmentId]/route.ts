import { z } from "zod";
import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { labEnrollmentUpdateSchema } from "@/lib/validations/admin";
import { updateEnrollmentStatus } from "@/server/services/admin/labs";

export const dynamic = "force-dynamic";

const paramsSchema = z.object({
  id: z.uuid(),
  enrollmentId: z.uuid(),
});

export const PATCH = withAdminMutationParams<{
  id: string;
  enrollmentId: string;
}>(
  async (request, context, params) => {
    const parsed = paramsSchema.parse(params);
    const input = parseJsonBody(
      labEnrollmentUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateEnrollmentStatus(
        parsed.id,
        parsed.enrollmentId,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
