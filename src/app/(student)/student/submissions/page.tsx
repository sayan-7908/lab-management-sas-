import type { Metadata } from "next";
import Link from "next/link";
import { SquareTerminal } from "lucide-react";
import {
  FilterBar,
  FilterField,
  Pagination,
  TableHead,
  TableShell,
} from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { StudentProfileMissingNotice } from "@/components/student/student-notices";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { formatDateTime, formatLanguage } from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { studentSubmissionListQuerySchema } from "@/lib/validations/submissions";
import { AppError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { listStudentSubmissions } from "@/server/services/student/submissions";

export const metadata: Metadata = {
  title: "Submissions",
};

const STATUS_OPTIONS = [
  ["PENDING", "Pending"],
  ["RUNNING", "Running"],
  ["ACCEPTED", "Accepted"],
  ["WRONG_ANSWER", "Wrong answer"],
  ["TIME_LIMIT_EXCEEDED", "Time limit exceeded"],
  ["MEMORY_LIMIT_EXCEEDED", "Memory limit exceeded"],
  ["COMPILATION_ERROR", "Compilation error"],
  ["RUNTIME_ERROR", "Runtime error"],
  ["SYSTEM_ERROR", "System error"],
] as const;

export default async function StudentSubmissionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("STUDENT");
  const query = parseQueryParams(
    studentSubmissionListQuerySchema,
    await searchParams,
  );

  let result: Awaited<ReturnType<typeof listStudentSubmissions>> | null = null;
  try {
    result = await listStudentSubmissions(user.id, query);
  } catch (error) {
    if (
      error instanceof AppError &&
      error.code === "STUDENT_PROFILE_MISSING"
    ) {
      return (
        <>
          <PageHeader
            title="Submissions"
            description="Your own run history and graded submissions."
          />
          <StudentProfileMissingNotice />
        </>
      );
    }
    throw error;
  }

  const filters = {
    kind: query.kind,
    status: query.status,
  };

  return (
    <>
      <PageHeader
        title="Submissions"
        description="Your own runs and graded submissions with verdicts and permitted result details."
      />

      <div className="space-y-6">
        <FilterBar basePath="/student/submissions">
          <FilterField label="Kind">
            <Select name="kind" defaultValue={query.kind}>
              <option value="all">Runs and submissions</option>
              <option value="submissions">Graded submissions</option>
              <option value="runs">Practice runs</option>
            </Select>
          </FilterField>
          <FilterField label="Status">
            <Select name="status" defaultValue={query.status ?? ""}>
              <option value="">All statuses</option>
              {STATUS_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </FilterField>
        </FilterBar>

        {result.items.length === 0 ? (
          <EmptyState
            icon={SquareTerminal}
            title="No submissions found"
            description={
              query.kind !== "all" || query.status
                ? "No submission matches the current filters. Try clearing them."
                : "Run or submit code from a problem workspace and your history will appear here."
            }
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Problem",
                  "Kind",
                  "Language",
                  "Status",
                  "Tests",
                  "Time",
                  "Memory",
                  "Submitted",
                  "",
                ]}
              />
              <tbody className="divide-y">
                {result.items.map((submission) => (
                  <tr key={submission.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        href={`/student/submissions/${submission.id}`}
                        className="text-sm font-medium text-foreground hover:underline"
                      >
                        {submission.problem.title}
                      </Link>
                      {submission.assignment && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {submission.assignment.title} · Q
                          {submission.assignment.order} ·{" "}
                          {submission.assignment.points} pts
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={submission.isRunOnly ? "outline" : "info"}
                      >
                        {submission.isRunOnly ? "Run" : "Submit"}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatLanguage(submission.language)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={submission.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {submission.passedTests ?? "—"} /{" "}
                      {submission.totalTests ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {submission.executionTimeMs !== null
                        ? `${submission.executionTimeMs} ms`
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                      {submission.memoryKb !== null
                        ? `${submission.memoryKb} KB`
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDateTime(submission.submittedAt)}
                    </td>
                    <td className="px-4 py-3">
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/student/submissions/${submission.id}`}>
                          View
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/student/submissions"
              meta={result.meta}
              filters={filters}
            />
          </>
        )}
      </div>
    </>
  );
}
