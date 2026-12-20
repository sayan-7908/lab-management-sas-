import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutation,
  withTeacherRead,
} from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import {
  assignmentListQuerySchema,
  teacherAssignmentCreateSchema,
} from "@/lib/validations/teaching";
import {
  createTeacherAssignment,
  listTeacherAssignments,
} from "@/server/services/teaching/assignments";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (request, context) => {
  const query = parseSearchParams(
    assignmentListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listTeacherAssignments(context.user.id, query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});

export const POST = withTeacherMutation(async (request, context) => {
  const input = parseJsonBody(
    teacherAssignmentCreateSchema,
    await readJsonBody(request),
  );
  return apiSuccess(
    await createTeacherAssignment(
      context.user.id,
      input,
      teacherServiceContext(request, context),
    ),
    { status: 201 },
  );
});
