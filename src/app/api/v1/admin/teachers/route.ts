import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import {
  parseSearchParams,
  peopleListQuerySchema,
  teacherCreateSchema,
} from "@/lib/validations/admin";
import {
  createTeacher,
  listTeachers,
} from "@/server/services/admin/people";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request) => {
  const query = parseSearchParams(
    peopleListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listTeachers(query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(teacherCreateSchema, await readJsonBody(request));
  const result = await createTeacher(
    input,
    adminServiceContext(request, context),
  );
  return apiSuccess(result, { status: 201 });
});
