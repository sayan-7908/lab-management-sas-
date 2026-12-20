import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminActionParams,
  withAdminMutationParams,
} from "@/server/api/admin-route";
import { readOptionalAssignmentAction } from "@/server/api/teaching-body";
import { testCaseUpdateSchema } from "@/lib/validations/teaching";
import {
  deleteAdminTestCase,
  updateAdminTestCase,
} from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const PATCH = withAdminMutationParams<{
  id: string;
  testCaseId: string;
}>(
  async (request, context, params) => {
    const input = parseJsonBody(
      testCaseUpdateSchema,
      await readJsonBody(request),
    );
    return apiSuccess(
      await updateAdminTestCase(
        params.id,
        params.testCaseId,
        input,
        adminServiceContext(request, context),
      ),
    );
  },
);

export const DELETE = withAdminActionParams<{
  id: string;
  testCaseId: string;
}>(
  async (request, context, params) => {
    const input = await readOptionalAssignmentAction(request);
    return apiSuccess(
      await deleteAdminTestCase(
        params.id,
        params.testCaseId,
        input.overrideReason,
        adminServiceContext(request, context),
      ),
    );
  },
);
