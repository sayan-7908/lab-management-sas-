import type { Metadata } from "next";
import Link from "next/link";
import { Award } from "lucide-react";
import {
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
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { parseQueryParams, toQueryString } from "@/lib/query";
import { studentGradeListQuerySchema } from "@/lib/validations/grading";
import { AppError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { listStudentGrades } from "@/server/services/grading/student-grades";

export const metadata: Metadata = {
  title: "My grades",
};

export default async function StudentGradesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("STUDENT");
  const query = parseQueryParams(
    studentGradeListQuerySchema,
    await searchParams,
  );
  let data: Awaited<ReturnType<typeof listStudentGrades>>;
  try {
    data = await listStudentGrades(user.id, query);
  } catch (error) {
    if (error instanceof AppError && error.code === "STUDENT_PROFILE_MISSING") {
      return (
        <>
          <PageHeader
            title="My grades"
            description="Your assignment evaluation results, marks, and feedback."
          />
          <StudentProfileMissingNotice />
        </>
      );
    }
    throw error;
  }

  const visibleResults = data.items.filter((item) => item.marksVisible);
  const bestPercentage = visibleResults.reduce<number | null>(
    (best, item) =>
      item.percentage !== null &&
      (best === null || item.percentage > best)
        ? item.percentage
        : best,
    null,
  );

  return (
    <>
      <PageHeader
        title="My grades"
        description="Your own assignment evaluation results, awarded marks, feedback, status, and grade history. Only you can see your grades and feedback."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href="/student/assignments">My assignments</Link>
          </Button>
        }
      />

      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Evaluations</CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {data.meta.total}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Finalized results</CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {visibleResults.length}
              </CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription>Best finalized percentage</CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {bestPercentage !== null ? `${bestPercentage}%` : "—"}
              </CardTitle>
            </CardHeader>
          </Card>
        </div>

        {data.items.length === 0 ? (
          <EmptyState
            icon={Award}
            title="No evaluation records yet"
            description="When you submit work for an assignment and your teacher's grading runs, your evaluation status and finalized marks will appear here."
          />
        ) : (
          <>
            <TableShell>
              <TableHead
                columns={[
                  "Assignment",
                  "Lab / Course",
                  "Status",
                  "Marks",
                  "Feedback",
                  "Finalized",
                  "Details",
                ]}
              />
              <tbody className="divide-y">
                {data.items.map((item) => (
                  <tr key={item.id} className="align-top">
                    <td className="px-4 py-3">
                      <Link
                        href={`/student/grades/${item.assignmentId}`}
                        className="text-sm font-medium text-foreground hover:underline"
                      >
                        {item.assignmentTitle}
                      </Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Due {formatDateTime(item.dueAt)}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {item.lab.code}
                      {item.course ? ` · ${item.course.code}` : ""}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={item.status} />
                      {item.status === "REVIEWED" && item.gradingMethod && (
                        <Badge variant="outline" className="mt-1 block w-fit">
                          {item.gradingMethod === "MANUAL"
                            ? "Includes manual grading"
                            : "Auto graded"}
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs tabular-nums">
                      {item.marksVisible && item.finalScore !== null ? (
                        <>
                          <span className="text-sm font-medium text-foreground">
                            {item.finalScore}
                          </span>{" "}
                          / {item.totalPoints}
                          <br />
                          <span className="text-muted-foreground">
                            {item.percentage}%
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">
                          Hidden until finalized
                        </span>
                      )}
                    </td>
                    <td className="max-w-64 px-4 py-3 text-xs text-muted-foreground">
                      {item.marksVisible
                        ? item.feedback || "No feedback"
                        : "Feedback appears after finalization"}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {item.finalizedAt
                        ? formatDateTime(item.finalizedAt)
                        : "Not finalized"}
                    </td>
                    <td className="px-4 py-3">
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/student/grades/${item.assignmentId}`}>
                          Open evaluation
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            <Pagination
              basePath="/student/grades"
              meta={data.meta}
              filters={{
                pageSize:
                  query.pageSize === 20 ? undefined : query.pageSize,
              }}
            />
            <p className="text-xs text-muted-foreground">
              Showing records for {data.student.studentId}
              {data.student.rollNumber
                ? ` (${data.student.rollNumber})`
                : ""}
              .{" "}
              <Link
                href={`/student/grades${toQueryString({ page: 1 })}`}
                className="hover:underline"
              >
                Back to first page
              </Link>
            </p>
          </>
        )}
      </div>
    </>
  );
}
