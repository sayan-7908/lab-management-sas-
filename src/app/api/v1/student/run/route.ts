import { apiSuccess, parseJsonBody, readJsonBody } from "@/server/api/handler";
import { withStudentMutation } from "@/server/api/student-route";
import { studentRunSchema } from "@/lib/validations/submissions";
import { createStudentRun } from "@/server/services/student/submissions";

export const dynamic = "force-dynamic";

export const POST = withStudentMutation(async (request, context) => {
  const input = parseJsonBody(studentRunSchema, await readJsonBody(request));
  return apiSuccess(await createStudentRun(context.user.id, input), {
    status: 201,
  });
});
