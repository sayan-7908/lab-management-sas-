import type { Metadata } from "next";
import Link from "next/link";
import { Award, SquareTerminal } from "lucide-react";
import { ExportFileButton } from "@/components/grading/export-file-button";
import {
  FilterBar,
  FilterField,
  Pagination,
  TableHead,
  TableShell,
} from "@/components/admin/list-controls";
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/format";
import { parseQueryParams, toQueryString } from "@/lib/query";
import { gradebookQuerySchema } from "@/lib/validations/grading";
import { NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getTeacherGradebook } from "@/server/services/grading/grades";
import { isNoActiveLabError } from "@/server/services/teaching/shared";

export const metadata: Metadata = {
  title: "Gradebook",
};

export default async function TeacherGradebookPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("TEACHER");
  const query = parseQueryParams(gradebookQuerySchema, await searchParams);

  let data: Awaited<ReturnType<typeof getTeacherGradebook>>;
  try {
    data = await getTeacherGradebook(user.id, query);
  } catch (error) {
    if (isNoActiveLabError(error)) {
      return (
        <>
          <PageHeader
            title="Gradebook"
            description="Assignment marks, feedback, and evaluation status for your selected lab."
          />
          <NoActiveLabNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) {
      return (
        <>
          <PageHeader
            title="Gradebook"
            description="Assignment marks, feedback, and evaluation status for your selected lab."
          />
          <EmptyState
            icon={Award}
            title="Filter not available"
            description="The selected assignment or batch does not belong to your selected lab."
            action={
              <Button asChild size="sm">
                <Link href="/teacher/grades">Reset filters</Link>
              </Button>
            }
          />
        </>
      );
    }
    throw error;
  }

  const filters = {
    assignmentId: query.assignmentId,
    batchId: query.batchId,
    status: query.status,
    q: query.q,
    sort: query.sort === "student" ? undefined : query.sort,
    order: query.order === "asc" ? undefined : query.order,
  };
  const selectedAssignment = data.assignment;
  const exportQuery = selectedAssignment
    ? `type=assignment-results&assignmentId=${encodeURIComponent(selectedAssignment.id)}`
    : "type=lab-performance";

  return (
    <>
      <PageHeader
        title="Gradebook"
        description={`Marks, feedback, and evaluation status for ${data.lab.name} (${data.lab.code}), including students who have not submitted.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportFileButton
              href={`/api/v1/teacher/exports?${exportQuery}&format=csv`}
              label={
                selectedAssignment ? "Export results CSV" : "Export lab CSV"
              }
            />
            <ExportFileButton
              href={`/api/v1/teacher/exports?${exportQuery}&format=pdf`}
              label={selectedAssignment ? "Export results PDF" : "Export lab PDF"}
            />
          </div>
        }
      />

      <div className="space-y-6">
        {data.assignments.length === 0 ? (
          <EmptyState
            icon={Award}
            title="No assignments yet"
            description="Create and publish an assignment for your selected lab to see the gradebook and not-submitted students here."
            action={
              <Button asChild size="sm">
                <Link href="/teacher/assignments/new">Create assignment</Link>
              </Button>
            }
          />
        ) : (
          <>
            <FilterBar basePath="/teacher/grades">
              <FilterField label="Assignment" className="min-w-56 flex-[2]">
                <Select
                  name="assignmentId"
                  defaultValue={query.assignmentId ?? ""}
                >
                  {data.assignments.map((assignment) => (
                    <option key={assignment.id} value={assignment.id}>
                      {assignment.title} ({assignment.status.toLowerCase()})
                    </option>
                  ))}
                </Select>
              </FilterField>
              <FilterField label="Search" className="min-w-40">
                <Input
                  type="search"
                  name="q"
                  defaultValue={query.q ?? ""}
                  placeholder="Student, ID, roll number"
                />
              </FilterField>
              <FilterField label="Batch">
                <Select name="batchId" defaultValue={query.batchId ?? ""}>
                  <option value="">All batches</option>
                  {data.batches.map((batch) => (
                    <option key={batch.id} value={batch.id}>
                      {batch.code} — {batch.name}
                    </option>
                  ))}
                </Select>
              </FilterField>
              <FilterField label="Status">
                <Select name="status" defaultValue={query.status ?? ""}>
                  <option value="">All statuses</option>
                  <option value="NOT_SUBMITTED">Not submitted</option>
                  <option value="PENDING">Pending</option>
                  <option value="AUTO_GRADED">Auto graded</option>
                  <option value="NEEDS_REVIEW">Needs review</option>
                  <option value="REVIEWED">Reviewed (finalized)</option>
                </Select>
              </FilterField>
              <FilterField label="Sort">
                <Select name="sort" defaultValue={query.sort}>
                  <option value="student">Student</option>
                  <option value="status">Status</option>
                  <option value="finalScore">Final marks</option>
                  <option value="submittedAt">Last submission</option>
                </Select>
              </FilterField>
              <FilterField label="Order">
                <Select name="order" defaultValue={query.order}>
                  <option value="asc">Ascending</option>
                  <option value="desc">Descending</option>
                </Select>
              </FilterField>
            </FilterBar>

            {selectedAssignment && (
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1.5">
                      <CardTitle className="flex items-center gap-2">
                        <Award className="size-4 text-primary" />
                        {selectedAssignment.title}
                      </CardTitle>
                      <CardDescription>
                        {selectedAssignment.questionCount} question
                        {selectedAssignment.questionCount === 1 ? "" : "s"}{" "}
                        · {selectedAssignment.totalPoints} points · due{" "}
                        {formatDateTime(selectedAssignment.dueAt)} ·{" "}
                        {selectedAssignment.allowLateSubmission
                          ? `late allowed (${selectedAssignment.latePenaltyPercent}% penalty)`
                          : "late submissions not allowed"}
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">
                        {data.meta.total} matching student
                        {data.meta.total === 1 ? "" : "s"}
                      </Badge>
                      <Button asChild size="sm" variant="outline">
                        <Link
                          href={`/teacher/assignments/${selectedAssignment.id}`}
                        >
                          Assignment details
                        </Link>
                      </Button>
                    </div>
                  </div>
                </CardHeader>
              </Card>
            )}

            {data.items.length === 0 ? (
              <EmptyState
                icon={Award}
                title="No assigned students found"
                description="No active enrolled student matches the current assignment targeting and filters."
              />
            ) : (
              <>
                <TableShell>
                  <TableHead
                    columns={[
                      "Student",
                      "Batch",
                      "Status",
                      "Auto / Final marks",
                      "Submission",
                      "Feedback",
                      "Actions",
                    ]}
                  />
                  <tbody className="divide-y">
                    {data.items.map((item) => (
                      <tr key={item.studentId} className="align-top">
                        <td className="px-4 py-3">
                          <p className="text-sm font-medium text-foreground">
                            {item.studentName}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {item.studentCode}
                            {item.rollNumber ? ` · ${item.rollNumber}` : ""}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {item.batch
                            ? `${item.batch.code} — ${item.batch.name}`
                            : "—"}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={item.status} />
                          {item.adjusted && (
                            <Badge variant="info" className="mt-1 block w-fit">
                              Adjusted
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          <span className="text-muted-foreground">
                            Auto:{" "}
                            <span className="font-medium text-foreground">
                              {item.autoScore ?? "—"}
                            </span>
                          </span>
                          <br />
                          <span className="text-muted-foreground">
                            Final:{" "}
                            <span className="font-medium text-foreground">
                              {item.finalScore ?? "—"}
                            </span>
                            {item.finalScore !== null
                              ? ` / ${item.totalPoints}`
                              : ""}
                          </span>
                          {item.isLate && (
                            <Badge variant="warning" className="mt-1 block w-fit">
                              Late
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {item.submittedCount > 0
                            ? `${item.submittedCount} submission${
                                item.submittedCount === 1 ? "" : "s"
                              } · ${item.acceptedCount} accepted`
                            : "Not submitted"}
                          <br />
                          {item.lastSubmittedAt
                            ? `Last ${formatDateTime(item.lastSubmittedAt)}`
                            : ""}
                        </td>
                        <td className="max-w-56 px-4 py-3 text-xs text-muted-foreground">
                          {item.feedback ? (
                            <span className="line-clamp-3">{item.feedback}</span>
                          ) : (
                            "—"
                          )}
                          {item.finalizedAt && (
                            <p className="mt-1 text-[11px]">
                              Finalized {formatDateTime(item.finalizedAt)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {selectedAssignment ? (
                            <Button asChild size="sm" variant="outline">
                              <Link
                                href={`/teacher/grades/${item.studentId}${toQueryString({ assignmentId: selectedAssignment.id })}`}
                              >
                                Open grade
                              </Link>
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              No assignment selected
                            </span>
                          )}
                          <Link
                            href={`/teacher/submissions${toQueryString({
                              assignmentId: selectedAssignment?.id,
                              studentId: item.studentId,
                            })}`}
                            className="mt-2 block text-xs text-muted-foreground hover:text-foreground hover:underline"
                          >
                            <SquareTerminal className="mr-1 inline size-3" />
                            View submissions
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
                <Pagination
                  basePath="/teacher/grades"
                  meta={data.meta}
                  filters={filters}
                />
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
