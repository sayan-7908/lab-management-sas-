import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import { semesterCreateSchema } from "@/lib/validations/admin";
import {
  createSemester,
  listSemesters,
} from "@/server/services/admin/reference-data";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async () => apiSuccess(await listSemesters()));

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(semesterCreateSchema, await readJsonBody(request));
  return apiSuccess(
    await createSemester(input, adminServiceContext(request, context)),
    { status: 201 },
  );
});
