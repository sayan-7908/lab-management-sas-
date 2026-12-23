import { toCsv } from "@/lib/csv";
import { createPdf } from "@/lib/pdf";
import type { TeacherExportQuery } from "@/lib/validations/grading";
import { NotFoundError } from "@/server/api/errors";
import { prisma } from "@/server/db/prisma";
import { getTeacherAnalytics } from "@/server/services/grading/analytics";
import { getTeacherGradebook } from "@/server/services/grading/grades";
import {
  auditTeachingAction,
  requireTeacherLabScope,
  type TeachingServiceContext,
} from "@/server/services/teaching/shared";

export interface TeacherCsvExportResult {
  filename: string;
  csv: string;
  rowCount: number;
}

export interface TeacherPdfExportResult {
  filename: string;
  bytes: Uint8Array;
  rowCount: number;
}

export type TeacherExportResult =
  | ({ format: "csv" } & TeacherCsvExportResult)
  | ({ format: "pdf" } & TeacherPdfExportResult);

function dateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatDateTimeCell(value: Date | null | undefined): string {
  return value ? value.toISOString() : "";
}

function slugifyFilename(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "assignment";
}

interface AssignmentResultRow {
  studentId: string;
  studentCode: string;
  rollNumber: string | null;
  studentName: string;
  batchCode: string;
  status: string;
  autoScore: number | null;
  finalScore: number | null;
  totalPoints: number;
  percentage: number | null;
  isLate: boolean;
  submittedCount: number;
  acceptedCount: number;
  lastSubmittedAt: Date | null;
  feedback: string | null;
  finalizedAt: Date | null;
}

async function loadAssignmentResultRows(
  userId: string,
  assignmentId: string,
): Promise<{
  assignment: {
    id: string;
    title: string;
    dueAt: Date;
    totalPoints: number;
    lab: { code: string; name: string };
  };
  rows: AssignmentResultRow[];
}> {
  const first = await getTeacherGradebook(userId, {
    page: 1,
    pageSize: 100,
    assignmentId,
    sort: "student",
    order: "asc",
  });
  if (!first.assignment) throw new NotFoundError("Assignment not found.");
  const items = [...first.items];
  for (let page = 2; page <= first.meta.totalPages; page += 1) {
    const next = await getTeacherGradebook(userId, {
      page,
      pageSize: 100,
      assignmentId,
      sort: "student",
      order: "asc",
    });
    items.push(...next.items);
  }
  return {
    assignment: {
      id: first.assignment.id,
      title: first.assignment.title,
      dueAt: first.assignment.dueAt,
      totalPoints: first.assignment.totalPoints,
      lab: { code: first.lab.code, name: first.lab.name },
    },
    rows: items.map((item) => ({
      studentId: item.studentId,
      studentCode: item.studentCode,
      rollNumber: item.rollNumber,
      studentName: item.studentName,
      batchCode: item.batch?.code ?? "",
      status: item.status,
      autoScore: item.autoScore,
      finalScore: item.finalScore,
      totalPoints: item.totalPoints,
      percentage:
        item.finalScore !== null && item.totalPoints > 0
          ? Math.round((item.finalScore / item.totalPoints) * 1000) / 10
          : null,
      isLate: item.isLate,
      submittedCount: item.submittedCount,
      acceptedCount: item.acceptedCount,
      lastSubmittedAt: item.lastSubmittedAt,
      feedback: item.feedback,
      finalizedAt: item.finalizedAt,
    })),
  };
}

/**
 * Teacher-scoped CSV/PDF exports. Lab scope is resolved from the session on
 * every call; assignment IDs from other labs produce 404.
 */
export async function exportTeacherAnalytics(
  userId: string,
  query: TeacherExportQuery,
  context: TeachingServiceContext,
): Promise<TeacherExportResult> {
  const scope = await requireTeacherLabScope(userId);
  const actor = await prisma.user.findUnique({
    where: { id: context.actorId },
    select: { name: true },
  });
  const generatedAt = new Date();
  const stamp = dateStamp();

  if (query.type === "assignment-results") {
    if (!query.assignmentId) throw new NotFoundError("Assignment not found.");
    const { assignment, rows } = await loadAssignmentResultRows(
      userId,
      query.assignmentId,
    );
    const filenameBase = `assignment-results-${slugifyFilename(assignment.title)}-${stamp}`;
    if (query.format === "csv") {
      const csv = toCsv(
        [
          "Student ID",
          "Roll Number",
          "Student Name",
          "Batch",
          "Status",
          "Auto Marks",
          "Final Marks",
          "Total Points",
          "Percentage",
          "Late",
          "Submitted Count",
          "Accepted Count",
          "Last Submitted At",
          "Finalized At",
          "Feedback",
        ],
        rows.map((row) => [
          row.studentCode,
          row.rollNumber ?? "",
          row.studentName,
          row.batchCode,
          row.status,
          row.autoScore ?? "",
          row.finalScore ?? "",
          row.totalPoints,
          row.percentage ?? "",
          row.isLate ? "Yes" : "No",
          row.submittedCount,
          row.acceptedCount,
          formatDateTimeCell(row.lastSubmittedAt),
          formatDateTimeCell(row.finalizedAt),
          row.feedback ?? "",
        ]),
      );
      await auditTeachingAction(context, {
        action: "ASSIGNMENT_RESULTS_EXPORTED",
        entityType: "Assignment",
        entityId: assignment.id,
        metadata: {
          format: "csv",
          assignmentId: assignment.id,
          labId: scope.lab.id,
          rowCount: rows.length,
        },
      });
      return {
        format: "csv",
        filename: `${filenameBase}.csv`,
        csv,
        rowCount: rows.length,
      };
    }
    const bytes = createPdf({
      title: `Assignment Results: ${assignment.title}`,
      subtitle: `${scope.lab.name} (${scope.lab.code})`,
      metadata: [
        `Deadline: ${assignment.dueAt.toISOString()}`,
        `Total points: ${assignment.totalPoints}`,
        `Assigned students: ${rows.length}`,
        `Generated: ${generatedAt.toISOString()}`,
        `Generated by: ${actor?.name ?? "Teacher"}`,
      ],
      sections: [
        {
          heading: "Student results",
          paragraphs:
            rows.length === 0
              ? ["No assigned students were found for this assignment."]
              : undefined,
          table: {
            columns: [
              { header: "Student ID", width: 1.2 },
              { header: "Name", width: 1.8 },
              { header: "Batch", width: 0.9 },
              { header: "Status", width: 1.1 },
              { header: "Auto", width: 0.6, align: "right" },
              { header: "Final", width: 0.6, align: "right" },
              { header: "Total", width: 0.6, align: "right" },
              { header: "Pct", width: 0.7, align: "right" },
            ],
            rows: rows.map((row) => [
              row.studentCode,
              row.studentName,
              row.batchCode,
              row.status,
              row.autoScore ?? "-",
              row.finalScore ?? "-",
              row.totalPoints,
              row.percentage !== null ? `${row.percentage}%` : "-",
            ]),
          },
        },
        ...(rows.some((row) => row.feedback)
          ? [
              {
                heading: "Feedback",
                table: {
                  columns: [
                    { header: "Student ID", width: 1 },
                    { header: "Name", width: 1.5 },
                    { header: "Feedback", width: 4 },
                  ],
                  rows: rows
                    .filter((row) => row.feedback)
                    .map((row) => [
                      row.studentCode,
                      row.studentName,
                      row.feedback ?? "",
                    ]),
                },
              },
            ]
          : []),
      ],
      footer: `${scope.lab.code} - Assignment results`,
    });
    await auditTeachingAction(context, {
      action: "ASSIGNMENT_RESULTS_EXPORTED",
      entityType: "Assignment",
      entityId: assignment.id,
      metadata: {
        format: "pdf",
        assignmentId: assignment.id,
        labId: scope.lab.id,
        rowCount: rows.length,
      },
    });
    return {
      format: "pdf",
      filename: `${filenameBase}.pdf`,
      bytes,
      rowCount: rows.length,
    };
  }

  // Lab performance export: assignment-level performance plus lab summary.
  const analytics = await getTeacherAnalytics(userId, {
    ...(query.assignmentId ? { assignmentId: query.assignmentId } : {}),
  });
  const rows = analytics.assignments;
  if (query.format === "csv") {
    const csv = toCsv(
      [
        "Assignment",
        "Status",
        "Deadline",
        "Total Points",
        "Assigned Students",
        "Submissions",
        "Accepted Submissions",
        "Accepted Rate %",
        "Completed Students",
        "Completion Rate %",
        "Graded Students",
        "Average Marks",
        "Highest Marks",
        "Lowest Marks",
        "Average Percentage",
      ],
      rows.map((row) => [
        row.title,
        row.status,
        row.dueAt.toISOString(),
        row.totalPoints,
        row.assignedStudents,
        row.submissionCount,
        row.acceptedSubmissionCount,
        row.acceptedRate,
        row.completedStudents,
        row.completionRate,
        row.gradedStudents,
        row.averageMarks ?? "",
        row.highestMarks ?? "",
        row.lowestMarks ?? "",
        row.averagePercentage ?? "",
      ]),
    );
    await auditTeachingAction(context, {
      action: "LAB_PERFORMANCE_EXPORTED",
      entityType: "Lab",
      entityId: scope.lab.id,
      metadata: {
        format: "csv",
        labId: scope.lab.id,
        assignmentId: query.assignmentId ?? null,
        rowCount: rows.length,
      },
    });
    return {
      format: "csv",
      filename: `lab-performance-${scope.lab.code.toLowerCase()}-${stamp}.csv`,
      csv,
      rowCount: rows.length,
    };
  }
  const bytes = createPdf({
    title: `Lab Performance: ${scope.lab.name}`,
    subtitle: `${scope.lab.code} - Teacher analytics export`,
    metadata: [
      `Active students: ${analytics.summary.activeStudents}`,
      `Assignments included: ${rows.length}`,
      `Completion rate: ${analytics.summary.completionRate}%`,
      `Acceptance rate: ${analytics.summary.acceptedRate}%`,
      `Average performance: ${
        analytics.summary.averagePercentage !== null
          ? `${analytics.summary.averagePercentage}%`
          : "No graded work yet"
      }`,
      `Generated: ${generatedAt.toISOString()}`,
      `Generated by: ${actor?.name ?? "Teacher"}`,
    ],
    sections: [
      {
        heading: "Assignment performance",
        paragraphs:
          rows.length === 0
            ? ["No published assignments are available for this lab."]
            : undefined,
        table: {
          columns: [
            { header: "Assignment", width: 2.2 },
            { header: "Assigned", width: 0.8, align: "right" },
            { header: "Subs", width: 0.7, align: "right" },
            { header: "Acc%", width: 0.7, align: "right" },
            { header: "Comp%", width: 0.7, align: "right" },
            { header: "Avg", width: 0.7, align: "right" },
            { header: "High", width: 0.7, align: "right" },
            { header: "Low", width: 0.7, align: "right" },
            { header: "Avg%", width: 0.7, align: "right" },
          ],
          rows: rows.map((row) => [
            row.title,
            row.assignedStudents,
            row.submissionCount,
            `${row.acceptedRate}%`,
            `${row.completionRate}%`,
            row.averageMarks ?? "-",
            row.highestMarks ?? "-",
            row.lowestMarks ?? "-",
            row.averagePercentage !== null ? `${row.averagePercentage}%` : "-",
          ]),
        },
      },
      ...rows.flatMap((row) =>
        row.batches.length > 0
          ? [
              {
                heading: `Batch performance: ${row.title}`,
                table: {
                  columns: [
                    { header: "Batch", width: 1.2 },
                    { header: "Assigned", width: 0.8, align: "right" as const },
                    { header: "Submitted", width: 0.8, align: "right" as const },
                    { header: "Completed", width: 0.9, align: "right" as const },
                    { header: "Comp%", width: 0.7, align: "right" as const },
                    { header: "Avg", width: 0.7, align: "right" as const },
                    { header: "Avg%", width: 0.7, align: "right" as const },
                  ],
                  rows: row.batches.map((batch) => [
                    `${batch.batch.code} - ${batch.batch.name}`,
                    batch.assignedStudents,
                    batch.submittedStudents,
                    batch.completedStudents,
                    `${batch.completionRate}%`,
                    batch.averageMarks ?? "-",
                    batch.averagePercentage !== null
                      ? `${batch.averagePercentage}%`
                      : "-",
                  ]),
                },
              },
            ]
          : [],
      ),
    ],
    footer: `${scope.lab.code} - Lab performance`,
  });
  await auditTeachingAction(context, {
    action: "LAB_PERFORMANCE_EXPORTED",
    entityType: "Lab",
    entityId: scope.lab.id,
    metadata: {
      format: "pdf",
      labId: scope.lab.id,
      assignmentId: query.assignmentId ?? null,
      rowCount: rows.length,
    },
  });
  return {
    format: "pdf",
    filename: `lab-performance-${scope.lab.code.toLowerCase()}-${stamp}.pdf`,
    bytes,
    rowCount: rows.length,
  };
}
