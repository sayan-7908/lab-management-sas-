import { apiSuccess, withAuthenticatedApi } from "@/server/api/handler";
import { listStudentAssignments } from "@/server/services/student/assignments";

export const dynamic = "force-dynamic";

export const GET = withAuthenticatedApi(
  async (_request, context) => {
    const result = await listStudentAssignments(context.user.id);
    return apiSuccess(result.assignments, {
      meta: {
        studentId: result.student.studentId,
        enrollments: result.enrollments.length,
      },
    });
  },
  { roles: ["STUDENT"] },
);
