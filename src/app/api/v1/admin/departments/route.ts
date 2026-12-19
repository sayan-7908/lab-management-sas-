import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import { departmentCreateSchema } from "@/lib/validations/admin";
import {
  createDepartment,
  listDepartments,
} from "@/server/services/admin/reference-data";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async () => apiSuccess(await listDepartments()));

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(departmentCreateSchema, await readJsonBody(request));
  const department = await createDepartment(
    input,
    adminServiceContext(request, context),
  );
  return apiSuccess(department, { status: 201 });
});
