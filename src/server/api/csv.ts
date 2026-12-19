import { NextResponse } from "next/server";
import type { ExportResult } from "@/server/services/admin/exports";

/** Builds a downloadable CSV response with attachment headers. */
export function csvResponse(result: ExportResult): NextResponse {
  return new NextResponse(result.csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
