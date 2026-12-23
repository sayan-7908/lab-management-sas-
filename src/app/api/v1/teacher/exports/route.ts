import { csvResponse } from "@/server/api/csv";
import { pdfResponse } from "@/server/api/pdf";
import {
  teacherServiceContext,
  withTeacherRead,
} from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { teacherExportQuerySchema } from "@/lib/validations/grading";
import { exportTeacherAnalytics } from "@/server/services/grading/exports";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (request, context) => {
  const query = parseSearchParams(
    teacherExportQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await exportTeacherAnalytics(
    context.user.id,
    query,
    teacherServiceContext(request, context),
  );
  return result.format === "csv" ? csvResponse(result) : pdfResponse(result);
});
