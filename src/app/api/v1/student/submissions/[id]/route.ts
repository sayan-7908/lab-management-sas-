import { z } from "zod";
import { apiSuccess } from "@/server/api/handler";
import { withStudentReadParams } from "@/server/api/student-route";
import { NotFoundError } from "@/server/api/errors";
import { getStudentSubmissionDetail } from "@/server/services/student/submissions";

export const dynamic = "force-dynamic";

const submissionIdSchema = z.uuid();

export const GET = withStudentReadParams<{ id: string }>(
  async (_request, context, params) => {
    const parsed = submissionIdSchema.safeParse(params.id);
    if (!parsed.success) {
      throw new NotFoundError("Submission not found.");
    }
    return apiSuccess(
      await getStudentSubmissionDetail(context.user.id, parsed.data),
    );
  },
);
