import type { Metadata } from "next";
import Link from "next/link";
import { Award, ChartColumn, SquareTerminal } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatDateTime, formatLanguage } from "@/lib/format";
import { parseQueryParams, toQueryString } from "@/lib/query";
import { teacherSubmissionListQuerySchema } from "@/lib/validations/grading";
import { NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import {
  getTeacherSubmissionFilterOptions,
  listTeacherSubmissions,
} from "@/server/services/grading/teacher-submissions";
import { isNoActiveLabError } from "@/server/services/teaching/shared";

export const metadata: Metadata = {
  title: "Submissions",
};

export default async function TeacherSubmissionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("TEACHER");
  const query = parseQueryParams(
    teacherSubmissionListQuerySchema,
    await searchParams,
  );

  let data: Awaited<ReturnType<typeof listTeacherSubmissions>> | null = null;
  let options: Awaited<
    ReturnType<typeof getTeacherSubmissionFilterOptions>
  > | null = null;
  try {
    [data, options] = await Promise.all([
      listTeacherSubmissions(user.id, query),
      getTeacherSubmissionFilterOptions(user.id),
    ]);
  } catch (error) {
    if (isNoActiveLabError(error)) {
      return (
        <>
          <PageHeader
            title="Submissions"
            description="Submission review and grading for your selected lab."
          />
          <NoActiveLabNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) {
      return (
        <>
          <PageHeader
            title="Submissions"
            description="Submission review and grading for your selected lab."
          />
          <EmptyState
            icon={SquareTerminal}
            title="Filter not available"
            description="One of the selected filters does not belong to your selected lab."
            action={
              <Button asChild size="sm">
                <Link href="/teacher/submissions">Reset filters</Link>
              </Button>
            }
          />
        </>
      );
    }
    throw error;
  }

  const filters = {
    q: query.q,
    assignmentId: query.assignmentId,
    studentId: query.studentId,
    batchId: query.batchId,
    status: query.status,
    kind: query.kind === "submissions" ? undefined : query.kind,
    from: query.from,
    to: query.to,
    sort: query.sort === "submittedAt" ? undefined : query.sort,
    order: query.order === "desc" ? undefined : query.order,
  };

  return (
    <>
      <PageHeader
        title="Submissions"
        description={`Review student code submissions and judge results for ${data.lab.name} (${data.lab.code}). Hidden tests are never exposed.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm" variant="outline">
              <Link href="/teacher/grades">
                <Award className="size-4" />
                Gradebook
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href="/teacher/analytics">
                <ChartColumn className="size-4" />
                Analytics
              </Link>
            </Button>
          </div>
        }
      />

      <div className="space-y-6">
        <FilterBar basePath="/teacher/submissions">
          <FilterField label="Search" className="min-w-44 flex-[2]">
            <Input
              type="search"
              name="q"
              defaultValue={query.q ?? ""}
              placeholder="Student, roll number, problem, assignment"
            />
          </FilterField>
          <FilterField label="Assignment">
            <Select name="assignmentId" defaultValue={query.assignmentId ?? ""}>
              <option value="">All assignments</option>
              {options.assignments.map((assignment) => (
                <option key={assignment.id} value={assignment.id}>
                  {assignment.title}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label="Student">
            <Select name="studentId" defaultValue={query.studentId ?? ""}>
              <option value="">All students</option>
              {options.students.map((student) => (
                <option key={student.id} value={student.id}>
                  {student.name} ({student.studentId})
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label="Batch">
            <Select name="batchId" defaultValue={query.batchId ?? ""}>
              <option value="">All batches</option>
              {options.batches.map((batch) => (
                <option key={batch.id} value={batch.id}>
                  {batch.code} — {batch.name}
                </option>
              ))}
            </Select>
          </FilterField>
          <FilterField label="Status">
            <Select name="status" defaultValue={query.status ?? ""}>
              <option value="">All statuses</option>
              <option value="PENDING">Pending</option>
              <option value="RUNNING">Running</option>
              <option value="ACCEPTED">Accepted</option>
              <option value="WRONG_ANSWER">Wrong answer</option>
              <option value="TIME_LIMIT_EXCEEDED">Time limit exceeded</option>
              <option value="MEMORY_LIMIT_EXCEEDED">
                Memory limit exceeded
              </option>
              <option value="COMPILATION_ERROR">Compilation error</option>
              <option value="RUNTIME_ERROR">Runtime error</option>
              <option value="SYSTEM_ERROR">System error</option>
            </Select>
          </FilterField>
          <FilterField label="Kind">
            <Select name="kind" defaultValue={query.kind}>
              <option value="submissions">Graded submissions</option>
              <option value="runs">Custom runs</option>
              <option value="all">All executions</option>
            </Select>
          </FilterField>
          <FilterField label="From">
            <Input type="date" name="from" defaultValue={query.from ?? ""} />
          </FilterField>
          <FilterField label="To">
            <Input type="date" name="to" defaultValue={query.to ?? ""} />
          </FilterField>
          <FilterField label="Sort">
            <Select name="sort" defaultValue={query.sort}>
              <option value="submittedAt">Submitted at</option>
              <option value="student">Student</option>
              <option value="status">Status</option>
              <option value="problem">Problem</option>
            </Select>
          </FilterField>
          <FilterField label="Order">
            <Select name="order" defaultValue={query.order}>
              <option value="desc">Newest / Z–A</option>
              <option value="asc">Oldest / A–Z</option>
            </Select>
          </FilterField>
        </FilterBar>

        {data.items.length === 0 ? (
          <EmptyState
            icon={SquareTerminal}
            title="No submissions found"
            description="No student execution matches the current filters. Try clearing filters or wait for students to submit code."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href="/teacher/submissions">Reset filters</Link>
              </Button>
            }
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Student",
                  "Assignment / Problem",
                  "Language",
                  "Submitted",
                  "Timing",
                  "Tests",
                  "Verdict",
                  "Details",
                ]}
              />
              <tbody className="divide-y">
                {data.items.map((item) => (
                  <tr key={item.id} className="align-top">
                    <td className="px-4 py-3">
                      <p className="text-sm font-medium text-foreground">
                        {item.student.name}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {item.student.studentId}
                        {item.student.rollNumber
                          ? ` · ${item.student.rollNumber}`
                          : ""}
                        {item.student.batch ? ` · ${item.student.batch.code}` : ""}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-sm font-medium text-foreground">
                        {item.problem.title}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {item.assignment
                          ? `${item.assignment.title} · Q${item.question?.order ?? "?"}`
                          : `Practice · ${formatLanguage(item.language)}`}
                      </p>
                      {item.isRunOnly && (
                        <Badge variant="outline" className="mt-1">
                          Custom run
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatLanguage(item.language)}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDateTime(item.submittedAt)}
                      {item.isLate && (
                        <Badge variant="warning" className="mt-1 block w-fit">
                          Late
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {item.executionTimeMs !== null
                        ? `${item.executionTimeMs} ms`
                        : "—"}
                      <br />
                      {item.memoryKb !== null ? `${item.memoryKb} KB` : ""}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {item.totalTests
                        ? `${item.passedTests ?? 0}/${item.totalTests}`
                        : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={item.status} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1.5 text-xs">
                        <Link
                          href={`/teacher/submissions/${item.id}`}
                          className="font-medium text-primary hover:underline"
                        >
                          Review code & results
                        </Link>
                        {item.assignment && item.question && (
                          <Link
                            href={`/teacher/grades/${item.student.id}${toQueryString({ assignmentId: item.assignment.id })}`}
                            className="text-muted-foreground hover:text-foreground hover:underline"
                          >
                            Open grade for {item.assignment.title}
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/teacher/submissions"
              meta={data.meta}
              filters={filters}
            />
          </>
        )}
      </div>
    </>
  );
}
