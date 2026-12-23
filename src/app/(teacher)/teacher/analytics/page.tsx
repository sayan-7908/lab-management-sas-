import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Award,
  ChartColumn,
  CircleCheck,
  ClipboardList,
  Users,
} from "lucide-react";
import { ExportFileButton } from "@/components/grading/export-file-button";
import {
  FilterBar,
  FilterField,
  TableHead,
  TableShell,
} from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { formatDateTime, formatDifficulty } from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { teacherAnalyticsQuerySchema } from "@/lib/validations/grading";
import { requireRole } from "@/server/auth/session";
import { getTeacherAnalytics } from "@/server/services/grading/analytics";
import { isNoActiveLabError } from "@/server/services/teaching/shared";

export const metadata: Metadata = {
  title: "Analytics",
};

export default async function TeacherAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("TEACHER");
  const query = parseQueryParams(
    teacherAnalyticsQuerySchema,
    await searchParams,
  );

  let analytics: Awaited<ReturnType<typeof getTeacherAnalytics>>;
  try {
    analytics = await getTeacherAnalytics(user.id, {});
  } catch (error) {
    if (isNoActiveLabError(error)) {
      return (
        <>
          <PageHeader
            title="Analytics"
            description="DB-backed performance analytics for your assigned lab."
          />
          <NoActiveLabNotice />
        </>
      );
    }
    throw error;
  }

  const selectedAssignment = query.assignmentId
    ? analytics.assignments.find((entry) => entry.id === query.assignmentId)
    : null;
  if (query.assignmentId && !selectedAssignment) notFound();

  const displayedAssignments = selectedAssignment
    ? [selectedAssignment]
    : analytics.assignments;
  const labCsvHref = `/api/v1/teacher/exports?type=lab-performance&format=csv${
    selectedAssignment
      ? `&assignmentId=${encodeURIComponent(selectedAssignment.id)}`
      : ""
  }`;
  const labPdfHref = `/api/v1/teacher/exports?type=lab-performance&format=pdf${
    selectedAssignment
      ? `&assignmentId=${encodeURIComponent(selectedAssignment.id)}`
      : ""
  }`;

  return (
    <>
      <PageHeader
        title="Analytics"
        description={`Database-backed student performance, completion, submission, and grading analytics for ${analytics.lab.name} (${analytics.lab.code}).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportFileButton href={labCsvHref} label="Lab performance CSV" />
            <ExportFileButton href={labPdfHref} label="Lab performance PDF" />
          </div>
        }
      />

      <div className="space-y-6">
        <FilterBar basePath="/teacher/analytics">
          <FilterField label="Assignment" className="min-w-64 flex-[2]">
            <Select
              name="assignmentId"
              defaultValue={query.assignmentId ?? ""}
            >
              <option value="">All published &amp; archived assignments</option>
              {analytics.assignments.map((assignment) => (
                <option key={assignment.id} value={assignment.id}>
                  {assignment.title} ({assignment.status.toLowerCase()})
                </option>
              ))}
            </Select>
          </FilterField>
        </FilterBar>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard
            label="Active students"
            value={analytics.summary.activeStudents}
            hint="Active lab enrollments"
            icon={Users}
          />
          <StatCard
            label="Completion rate"
            value={`${analytics.summary.completionRate}%`}
            hint={`${analytics.summary.completedStudents} of ${analytics.summary.assignedStudentAssignments} assigned student-assignments completed`}
            icon={CircleCheck}
          />
          <StatCard
            label="Acceptance rate"
            value={`${analytics.summary.acceptedRate}%`}
            hint={`${analytics.summary.acceptedSubmissionCount} accepted of ${analytics.summary.submissionCount} submissions`}
            icon={ChartColumn}
          />
          <StatCard
            label="Average performance"
            value={
              analytics.summary.averagePercentage !== null
                ? `${analytics.summary.averagePercentage}%`
                : "—"
            }
            hint={`${analytics.summary.gradedStudents} graded student-assignments`}
            icon={Award}
          />
          <StatCard
            label="Pending evaluation"
            value={analytics.summary.pendingEvaluation}
            hint="Grades in PENDING or NEEDS_REVIEW"
            icon={ClipboardList}
          />
        </div>

        {analytics.assignments.length === 0 ? (
          <EmptyState
            icon={ChartColumn}
            title="No assignments to analyse yet"
            description="Publish or archive an assignment for your lab to see live analytics here."
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Assignment",
                  "Status",
                  "Deadline",
                  "Assigned",
                  "Submissions",
                  "Acceptance",
                  "Completion",
                  "Graded",
                  "Marks (avg / high / low)",
                  "Exports",
                ]}
              />
              <tbody className="divide-y">
                {analytics.assignments.map((assignment) => (
                  <tr key={assignment.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        href={`/teacher/assignments/${assignment.id}`}
                        className="text-sm font-medium text-foreground hover:underline"
                      >
                        {assignment.title}
                      </Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {assignment.questionCount} question
                        {assignment.questionCount === 1 ? "" : "s"} ·{" "}
                        {assignment.totalPoints} pts
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={assignment.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDateTime(assignment.dueAt)}
                    </td>
                    <td className="px-4 py-3 text-sm tabular-nums">
                      {assignment.assignedStudents}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {assignment.submissionCount} total
                      <br />
                      {assignment.acceptedSubmissionCount} accepted
                    </td>
                    <td className="px-4 py-3 text-sm tabular-nums">
                      {assignment.acceptedRate}%
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {assignment.completedStudents}/
                      {assignment.assignedStudents} ({assignment.completionRate}
                      %)
                    </td>
                    <td className="px-4 py-3 text-sm tabular-nums">
                      {assignment.gradedStudents}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {assignment.averageMarks !== null
                        ? `${assignment.averageMarks} / ${assignment.highestMarks} / ${assignment.lowestMarks}`
                        : "No graded work"}
                      {assignment.averagePercentage !== null && (
                        <>
                          <br />
                          {assignment.averagePercentage}%
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1.5">
                        <ExportFileButton
                          href={`/api/v1/teacher/exports?type=assignment-results&format=csv&assignmentId=${assignment.id}`}
                          label="CSV"
                        />
                        <ExportFileButton
                          href={`/api/v1/teacher/exports?type=assignment-results&format=pdf&assignmentId=${assignment.id}`}
                          label="PDF"
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>

            <div className="space-y-6">
              {displayedAssignments.map((assignment) => (
                <div key={assignment.id} className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-semibold tracking-tight text-foreground">
                        {assignment.title}
                      </h2>
                      <p className="text-sm text-muted-foreground">
                        Batch-wise and question-wise performance. Late policy:{" "}
                        {assignment.allowLateSubmission
                          ? `${assignment.latePenaltyPercent}% penalty`
                          : "late submissions not allowed"}
                        .
                      </p>
                    </div>
                    <Badge variant="outline">
                      {assignment.assignedStudents} assigned ·{" "}
                      {assignment.completionRate}% complete
                    </Badge>
                  </div>

                  <div className="grid gap-6 xl:grid-cols-2">
                    <div className="space-y-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        Batch-wise performance
                      </h3>
                      {assignment.batches.length === 0 ? (
                        <EmptyState
                          icon={Users}
                          title="No batches linked"
                          description="This lab has no batches linked for this assignment."
                          className="py-6"
                        />
                      ) : (
                        <TableShell>
                          <TableHead
                            columns={[
                              "Batch",
                              "Assigned",
                              "Submitted",
                              "Completed",
                              "Avg marks",
                              "Avg %",
                            ]}
                          />
                          <tbody className="divide-y">
                            {assignment.batches.map((batch) => (
                              <tr key={batch.batch.id} className="align-top">
                                <td className="px-4 py-3 text-xs font-medium text-foreground">
                                  {batch.batch.code} — {batch.batch.name}
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {batch.assignedStudents}
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {batch.submittedStudents}
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {batch.completedStudents} (
                                  {batch.completionRate}%)
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {batch.averageMarks ?? "—"}
                                  {batch.averageMarks !== null
                                    ? ` / ${batch.highestMarks} / ${batch.lowestMarks}`
                                    : ""}
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {batch.averagePercentage !== null
                                    ? `${batch.averagePercentage}%`
                                    : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </TableShell>
                      )}
                    </div>

                    <div className="space-y-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        Question-wise performance
                      </h3>
                      {assignment.questions.length === 0 ? (
                        <EmptyState
                          icon={ClipboardList}
                          title="No questions attached"
                          description="This assignment has no questions yet."
                          className="py-6"
                        />
                      ) : (
                        <TableShell>
                          <TableHead
                            columns={[
                              "Question",
                              "Difficulty",
                              "Points",
                              "Submissions",
                              "Accepted rate",
                              "Credited students",
                              "Avg final",
                            ]}
                          />
                          <tbody className="divide-y">
                            {assignment.questions.map((question) => (
                              <tr
                                key={question.assignmentQuestionId}
                                className="align-top"
                              >
                                <td className="px-4 py-3 text-xs font-medium text-foreground">
                                  Q{question.order}. {question.problem.title}
                                </td>
                                <td className="px-4 py-3 text-xs text-muted-foreground">
                                  {formatDifficulty(question.problem.difficulty)}
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {question.points}
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {question.submissionCount} (
                                  {question.acceptedSubmissionCount} accepted)
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {question.acceptedRate}%
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {question.creditedStudentCount}/
                                  {assignment.assignedStudents}
                                </td>
                                <td className="px-4 py-3 text-xs tabular-nums">
                                  {question.averageFinalScore ?? "—"}
                                  {question.averageAutoScore !== null &&
                                  question.averageFinalScore !== null &&
                                  question.averageAutoScore !==
                                    question.averageFinalScore
                                    ? ` (auto ${question.averageAutoScore})`
                                    : ""}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </TableShell>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <p className="text-xs text-muted-foreground">
          Generated at {formatDateTime(analytics.generatedAt)} from live
          database records in {analytics.lab.name}. No estimated or placeholder
          metrics are used.
        </p>
      </div>
    </>
  );
}
