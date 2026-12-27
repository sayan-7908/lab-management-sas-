import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, ClipboardList, Lock } from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { AssignmentForm } from "@/components/teaching/assignment-form";
import {
  AssignmentLifecyclePanel,
  AssignmentQuestionsPanel,
} from "@/components/teaching/assignment-panels";
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
import { DetailList } from "@/components/shared/detail-list";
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
import { idParamSchema } from "@/lib/validations/admin";
import { NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getTeacherAssignmentDetail } from "@/server/services/teaching/assignments";
import { isNoActiveLabError } from "@/server/services/teaching/shared";
import { getTeacherAssignmentFormOptions } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "Assignment detail",
};

export default async function TeacherAssignmentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireRole("TEACHER");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();

  let assignment: Awaited<ReturnType<typeof getTeacherAssignmentDetail>> | null =
    null;
  try {
    assignment = await getTeacherAssignmentDetail(user.id, parsed.data.id);
  } catch (error) {
    if (isNoActiveLabError(error)) {
      return (
        <>
          <BackLink href="/teacher/assignments" label="Back to assignments" />
          <PageHeader title="Assignment detail" description="Assignment in your selected lab." />
          <NoActiveLabNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  if (!assignment) notFound();

  const options = await getTeacherAssignmentFormOptions(user.id);
  const isDraft = assignment.status === "DRAFT";

  return (
    <>
      <BackLink href="/teacher/assignments" label="Back to assignments" />
      <PageHeader
        title={assignment.title}
        description={assignment.description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono">
              {assignment.lab.code}
            </Badge>
            <StatusBadge status={assignment.status} />
          </div>
        }
      />

      <div className="space-y-6">
        {isDraft && assignment.publishIssues.length > 0 && (
          <Alert variant="warning">
            <CalendarClock />
            <AlertDescription>
              <p className="font-medium text-foreground">
                Publish readiness: resolve these {assignment.publishIssues.length}{" "}
                item{assignment.publishIssues.length === 1 ? "" : "s"} before
                publishing.
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                {assignment.publishIssues.map((issue, index) => (
                  <li key={`${issue.path}-${index}`}>{issue.message}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {!isDraft && (
          <Alert variant="info">
            <Lock />
            <AlertDescription>
              This assignment is {assignment.status.toLowerCase()} and is locked
              for teacher edits. Questions, test cases, and assignment details
              cannot be changed; only a Super Admin can apply an audited
              override.
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ClipboardList className="size-4 text-primary" />
                  Assignment overview
                </CardTitle>
                <CardDescription>
                  Timeline, targeting, and scoring for this assignment.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <DetailList
                  items={[
                    { label: "Lab", value: `${assignment.lab.name} (${assignment.lab.code})` },
                    {
                      label: "Course",
                      value: assignment.course
                        ? `${assignment.course.code} — ${assignment.course.name}`
                        : "No course linked",
                    },
                    { label: "Starts at", value: formatDateTime(assignment.startAt) },
                    { label: "Deadline", value: formatDateTime(assignment.dueAt) },
                    {
                      label: "Late submissions",
                      value: assignment.allowLateSubmission
                        ? `Allowed with ${assignment.latePenaltyPercent}% penalty`
                        : "Not allowed",
                    },
                    {
                      label: "Questions",
                      value: `${assignment.questionCount} question${
                        assignment.questionCount === 1 ? "" : "s"
                      } · ${assignment.totalPoints} points`,
                    },
                    {
                      label: "Batch targeting",
                      value:
                        assignment.batches.length === 0
                          ? "Whole lab"
                          : assignment.batches
                              .map((entry) => `${entry.batch.code} (${entry.batch.name})`)
                              .join(", "),
                    },
                    {
                      label: "Instructions",
                      value: assignment.instructions || "No extra instructions",
                    },
                    {
                      label: "Created by",
                      value: assignment.createdBy.name,
                    },
                    {
                      label: "Published at",
                      value: assignment.publishedAt
                        ? formatDateTime(assignment.publishedAt)
                        : "Not published",
                    },
                    {
                      label: "Archived at",
                      value: assignment.archivedAt
                        ? formatDateTime(assignment.archivedAt)
                        : "Not archived",
                    },
                  ]}
                />
              </CardContent>
            </Card>

            {isDraft ? (
              <Card>
                <CardHeader>
                  <CardTitle>Edit assignment details</CardTitle>
                  <CardDescription>
                    Changes are allowed while the assignment is a draft.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <AssignmentForm
                    mode="teacher"
                    apiBase="/api/v1/teacher"
                    detailBasePath="/teacher/assignments"
                    courses={options.courses}
                    batches={options.batches}
                    assignment={{
                      id: assignment.id,
                      labId: assignment.labId,
                      title: assignment.title,
                      description: assignment.description,
                      instructions: assignment.instructions,
                      courseId: assignment.courseId,
                      startAt: assignment.startAt.toISOString(),
                      dueAt: assignment.dueAt.toISOString(),
                      allowLateSubmission: assignment.allowLateSubmission,
                      latePenaltyPercent: assignment.latePenaltyPercent,
                      batchIds: assignment.batches.map((entry) => entry.batchId),
                    }}
                  />
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardHeader>
                  <CardTitle>Edit assignment details</CardTitle>
                  <CardDescription>
                    Published and archived assignments are read-only for
                    teachers.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Alert variant="info">
                    <Lock />
                    <AlertDescription>
                      The assignment is locked. Return it to draft or change it
                      only through a Super Admin override.
                    </AlertDescription>
                  </Alert>
                </CardContent>
              </Card>
            )}

            <AssignmentQuestionsPanel
              mode="teacher"
              apiBase="/api/v1/teacher"
              assignmentId={assignment.id}
              assignmentStatus={assignment.status}
              questions={assignment.questions.map((question) => ({
                id: question.id,
                problemId: question.problemId,
                order: question.order,
                points: question.points,
                problem: {
                  id: question.problem.id,
                  title: question.problem.title,
                  difficulty: question.problem.difficulty,
                  status: question.problem.status,
                },
              }))}
              problems={options.problems}
            />
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Quick links</CardTitle>
                <CardDescription>
                  Manage problems attached to this assignment.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col gap-2">
                  <Link
                    href="/teacher/problems"
                    className="rounded-lg border px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                  >
                    Open question bank
                  </Link>
                  <Link
                    href="/teacher/assignments"
                    className="rounded-lg border px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                  >
                    Back to all assignments
                  </Link>
                </div>
              </CardContent>
            </Card>

            <AssignmentLifecyclePanel
              mode="teacher"
              apiBase="/api/v1/teacher"
              assignmentId={assignment.id}
              status={assignment.status}
              listPath="/teacher/assignments"
            />
          </div>
        </div>
      </div>
    </>
  );
}
