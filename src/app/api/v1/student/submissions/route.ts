import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import {
  withStudentMutation,
  withStudentRead,
} from "@/server/api/student-route";
import { parseSearchParams } from "@/lib/validations/admin";
import {
  studentSubmissionListQuerySchema,
  studentSubmitSchema,
} from "@/lib/validations/submissions";
import {
  createStudentSubmission,
  listStudentSubmissions,
} from "@/server/services/student/submissions";

export const dynamic = "force-dynamic";

export const GET = withStudentRead(async (request, context) => {
  const query = parseSearchParams(
    studentSubmissionListQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await listStudentSubmissions(context.user.id, query);
  return apiSuccess(result.items, { meta: { ...result.meta } });
});

export const POST = withStudentMutation(async (request, context) => {
  const input = parseJsonBody(studentSubmitSchema, await readJsonBody(request));
  return apiSuccess(await createStudentSubmission(context.user.id, input), {
    status: 201,
  });
});
