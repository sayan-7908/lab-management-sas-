import { csvResponse } from "@/server/api/csv";
import { pdfResponse } from "@/server/api/pdf";
import {
  teacherServiceContext,
  withTeacherRead,
} from "@/server/api/teacher-route";
import { parseSearchParams } from "@/lib/validations/admin";
import { teacherReportQuerySchema } from "@/lib/validations/engagement";
import { exportTeacherReport } from "@/server/services/grading/reports";

export const dynamic = "force-dynamic";

export const GET = withTeacherRead(async (request, context) => {
  const query = parseSearchParams(
    teacherReportQuerySchema,
    request.nextUrl.searchParams,
  );
  const result = await exportTeacherReport(
    context.user.id,
    query,
    teacherServiceContext(request, context),
    context.user.name,
  );
  return result.format === "csv" ? csvResponse(result) : pdfResponse(result);
});
