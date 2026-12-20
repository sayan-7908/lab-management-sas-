import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, ClipboardList, Lock, ShieldAlert } from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { AssignmentForm } from "@/components/teaching/assignment-form";
import {
  AssignmentLifecyclePanel,
  AssignmentQuestionsPanel,
} from "@/components/teaching/assignment-panels";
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
import { getAdminAssignmentDetail } from "@/server/services/teaching/assignments";
import { getAdminAssignmentFormOptions } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "Assignment detail",
};

export default async function AdminAssignmentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRole("SUPER_ADMIN");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();

  let assignment: Awaited<ReturnType<typeof getAdminAssignmentDetail>> | null =
    null;
  try {
    assignment = await getAdminAssignmentDetail(parsed.data.id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  if (!assignment) notFound();

  const options = await getAdminAssignmentFormOptions(assignment.labId);
  const labOption = options.labs.find((lab) => lab.id === assignment.labId);
  const batches = labOption?.batches ?? [];
  const isLocked = assignment.isLocked;

  return (
    <>
      <BackLink href="/admin/assignments" label="Back to assignments" />
      <PageHeader
        title={assignment.title}
        description={assignment.description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono">
              {assignment.lab.code}
            </Badge>
            <StatusBadge status={assignment.status} />
            {isLocked && (
              <Badge variant="outline" className="gap-1">
                <Lock className="size-3" />
                Locked for teachers
              </Badge>
            )}
          </div>
        }
      />

      <div className="space-y-6">
        {isLocked && (
          <Alert variant="warning">
            <ShieldAlert />
            <AlertDescription>
              <p className="font-medium text-foreground">
                Super-admin override mode
              </p>
              <p className="mt-1 text-xs leading-relaxed">
                This assignment is {assignment.status.toLowerCase()}. Editing
                details or questions, returning it to draft, or archiving it
                requires a recorded override reason and is captured in the audit
                log. Teacher accounts cannot see or use override reasons.
              </p>
            </AlertDescription>
          </Alert>
        )}

        {assignment.status === "DRAFT" &&
          assignment.publishIssues.length > 0 && (
            <Alert variant="warning">
              <CalendarClock />
              <AlertDescription>
                <p className="font-medium text-foreground">
                  Publish readiness: {assignment.publishIssues.length} issue
                  {assignment.publishIssues.length === 1 ? "" : "s"} to resolve.
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  {assignment.publishIssues.map((issue, index) => (
                    <li key={`${issue.path}-${index}`}>{issue.message}</li>
                  ))}
                </ul>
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
                  Ownership, timeline, targeting, and audit metadata.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <DetailList
                  items={[
                    {
                      label: "Lab",
                      value: (
                        <Link
                          href={`/admin/labs/${assignment.lab.id}`}
                          className="text-primary hover:underline"
                        >
                          {assignment.lab.name} ({assignment.lab.code})
                        </Link>
                      ),
                    },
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
                      value: `${assignment.createdBy.name} (${assignment.createdBy.email})`,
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

            <Card>
              <CardHeader>
                <CardTitle>Edit assignment details</CardTitle>
                <CardDescription>
                  {isLocked
                    ? "Locked content requires an override reason below; the change is recorded in the audit log."
                    : "Draft assignments can be edited without an override reason."}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <AssignmentForm
                  mode="admin"
                  apiBase="/api/v1/admin"
                  detailBasePath="/admin/assignments"
                  courses={options.courses}
                  batches={batches}
                  overrideRequired={isLocked}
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

            <AssignmentQuestionsPanel
              mode="admin"
              apiBase="/api/v1/admin"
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
            <AssignmentLifecyclePanel
              mode="admin"
              apiBase="/api/v1/admin"
              assignmentId={assignment.id}
              status={assignment.status}
              listPath="/admin/assignments"
            />
            <Card>
              <CardHeader>
                <CardTitle>Related workspace</CardTitle>
                <CardDescription>
                  Jump to the owning lab or problem bank.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex flex-col gap-2">
                  <Link
                    href={`/admin/labs/${assignment.lab.id}`}
                    className="rounded-lg border px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                  >
                    Open lab management
                  </Link>
                  <Link
                    href="/admin/problems"
                    className="rounded-lg border px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
                  >
                    Open problem bank
                  </Link>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
