import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutation,
  withTeacherRead,
} from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import {
  problemListQuerySchema,
  teacherProblemCreateSchema,
} from "@/lib/validations/teaching";
import {
  createTeacherProblem,
  listTeacherProblems,
} from "@/server/services/teaching/problems";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (request, context) => {
  const query = parseSearchParams(
    problemListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listTeacherProblems(context.user.id, query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});

export const POST = withTeacherMutation(async (request, context) => {
  const input = parseJsonBody(
    teacherProblemCreateSchema,
    await readJsonBody(request),
  );
  return apiSuccess(
    await createTeacherProblem(
      context.user.id,
      input,
      teacherServiceContext(request, context),
    ),
    { status: 201 },
  );
});
