import type { Metadata } from "next";
import Link from "next/link";
import { SquareTerminal } from "lucide-react";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { requireRole } from "@/server/auth/session";
import { isNoActiveLabError } from "@/server/services/teaching/shared";
import { getTeacherSubmissionsOverview } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "Submissions",
};

export default async function TeacherSubmissionsPage() {
  const user = await requireRole("TEACHER");

  let data: Awaited<ReturnType<typeof getTeacherSubmissionsOverview>> | null =
    null;
  try {
    data = await getTeacherSubmissionsOverview(user.id);
  } catch (error) {
    if (!isNoActiveLabError(error)) throw error;
  }

  if (!data) {
    return (
      <>
        <PageHeader
          title="Submissions"
          description="Submission review and grading for your lab."
        />
        <NoActiveLabNotice />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Submissions"
        description={`Submission readiness for ${data.lab.name} (${data.lab.code}).`}
        actions={
          <Badge variant="outline" className="font-mono">
            {data.lab.code}
          </Badge>
        }
      />

      <div className="space-y-6">
        <Alert variant="info">
          <SquareTerminal />
          <AlertDescription>{data.note}</AlertDescription>
        </Alert>

        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Submission review</CardTitle>
              <CardDescription>
                Student code submissions will be listed here when the judge
                pipeline is enabled.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <EmptyState
                icon={SquareTerminal}
                title="Submissions not available yet"
                description="Submission review and gradebook workflows arrive with the grading phase. No placeholder submission counts are shown."
                className="py-6"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Grading and marks</CardTitle>
              <CardDescription>
                Per-question scores and grading controls will be available in
                Phase 5.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <EmptyState
                icon={SquareTerminal}
                title="Grading not available yet"
                description="Marks, feedback, and evaluation workflows arrive with the grading phase. No simulated grades are shown."
                className="py-6"
              />
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Assignment targeting overview</CardTitle>
            <CardDescription>
              Live assignment and active-student counts to help plan review once
              submissions are available.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.assignments.length === 0 ? (
              <EmptyState
                icon={SquareTerminal}
                title="No assignments yet"
                description="Create and publish assignments for your lab to see targeted active-student counts here."
                className="py-6"
              />
            ) : (
              <TableShell>
                <TableHead
                  columns={[
                    "Assignment",
                    "Status",
                    "Deadline",
                    "Questions",
                    "Targeting",
                    "Active students targeted",
                  ]}
                />
                <tbody className="divide-y">
                  {data.assignments.map((assignment) => (
                    <tr key={assignment.id} className="align-top">
                      <td className="px-4 py-3">
                        <Link
                          href={`/teacher/assignments/${assignment.id}`}
                          className="text-sm font-medium text-foreground hover:underline"
                        >
                          {assignment.title}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={assignment.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {formatDateTime(assignment.dueAt)}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {assignment.questionCount} question
                        {assignment.questionCount === 1 ? "" : "s"} ·{" "}
                        {assignment.totalPoints} pts
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {assignment.batchCount === 0
                          ? "Whole lab"
                          : `${assignment.batchCount} batch${
                              assignment.batchCount === 1 ? "" : "es"
                            }`}
                      </td>
                      <td className="px-4 py-3 text-sm font-medium text-foreground tabular-nums">
                        {assignment.targetedStudents}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
