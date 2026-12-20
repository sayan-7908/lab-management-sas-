import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { testCaseCreateSchema } from "@/lib/validations/teaching";
import { createAdminTestCase } from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const POST = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      testCaseCreateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await createAdminTestCase(
        params.id,
        input,
        adminServiceContext(request, context),
      ),
      { status: 201 },
    );
  },
);
