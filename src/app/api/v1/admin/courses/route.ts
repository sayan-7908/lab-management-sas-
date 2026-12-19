import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import { courseCreateSchema } from "@/lib/validations/admin";
import {
  createCourse,
  listCourses,
} from "@/server/services/admin/reference-data";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async () => apiSuccess(await listCourses()));

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(courseCreateSchema, await readJsonBody(request));
  return apiSuccess(
    await createCourse(input, adminServiceContext(request, context)),
    { status: 201 },
  );
});
