import {
  apiSuccess,
  parseJsonBody,
  readOptionalJsonBody,
} from "@/server/api/handler";
import {
  teacherServiceContext,
  withTeacherMutationParams,
} from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { idParamSchema } from "@/lib/validations/admin";
import {
  gradeDetailQuerySchema,
  gradeFinalizeSchema,
} from "@/lib/validations/grading";
import { finalizeTeacherGrade } from "@/server/services/grading/grades";

export const dynamic = "force-dynamic";

export const POST = withTeacherMutationParams<{ studentId: string }>(
  async (request, context, params) => {
    const { id } = parseJsonBody(idParamSchema, { id: params.studentId });
    const query = parseSearchParams(
      gradeDetailQuerySchema,
      request.nextUrl.searchParams,
    );
    const rawBody = await readOptionalJsonBody(request);
    const input = parseJsonBody(gradeFinalizeSchema, rawBody ?? {});
    return apiSuccess(
      await finalizeTeacherGrade(
        context.user.id,
        id,
        query.assignmentId,
        input,
        teacherServiceContext(request, context),
      ),
    );
  },
);
