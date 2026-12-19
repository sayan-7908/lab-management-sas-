import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  adminServiceContext,
  withAdminMutation,
  withAdminRead,
} from "@/server/api/admin-route";
import {
  parseSearchParams,
  peopleListQuerySchema,
  studentCreateSchema,
} from "@/lib/validations/admin";
import {
  createStudent,
  listStudents,
} from "@/server/services/admin/people";

export const dynamic = "force-dynamic";

export const GET = withAdminRead(async (request) => {
  const query = parseSearchParams(
    peopleListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listStudents(query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});

export const POST = withAdminMutation(async (request, context) => {
  const input = parseJsonBody(studentCreateSchema, await readJsonBody(request));
  const result = await createStudent(
    input,
    adminServiceContext(request, context),
  );
  return apiSuccess(result, { status: 201 });
});
