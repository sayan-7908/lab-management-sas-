import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { testCaseReorderSchema } from "@/lib/validations/teaching";
import { reorderAdminTestCases } from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const PUT = withAdminMutationParams<{ id: string }>(
  async (request, context, params) => {
    const input = parseJsonBody(
      testCaseReorderSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await reorderAdminTestCases(
        params.id,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);
