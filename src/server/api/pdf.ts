import { NextResponse } from "next/server";

export interface PdfExportResult {
  filename: string;
  bytes: Uint8Array;
  rowCount: number;
}

/** Builds a downloadable PDF response with attachment headers. */
export function pdfResponse(result: PdfExportResult): NextResponse {
  const body = new Blob([result.bytes as BlobPart], {
    type: "application/pdf",
  });
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}
