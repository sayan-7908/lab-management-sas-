import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { problemStatusActionSchema } from "@/lib/validations/teaching";
import { setAdminProblemStatus } from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const POST = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      problemStatusActionSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await setAdminProblemStatus(
        params.id,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
