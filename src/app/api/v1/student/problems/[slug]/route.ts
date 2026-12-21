import { apiSuccess } from "@/server/api/handler";
import { withStudentReadParams } from "@/server/api/student-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { studentProblemDetailQuerySchema } from "@/lib/validations/submissions";
import { getStudentProblemWorkspace } from "@/server/services/student/workspace";

export const dynamic = "force-dynamic";

export const GET = withStudentReadParams<{ slug: string }>(
  async (request, context, params) => {
    const query = parseSearchParams(
      studentProblemDetailQuerySchema,
      request.nextUrl.searchParams,
    );
    return apiSuccess(
      await getStudentProblemWorkspace(context.user.id, params.slug, {
        assignmentId: query.assignmentId ?? null,
      }),
    );
  },
);
