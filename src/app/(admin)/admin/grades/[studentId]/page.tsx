import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Award, History, ShieldAlert, SquareTerminal } from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { GradeEditor } from "@/components/grading/grade-editor";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime, formatLanguage } from "@/lib/format";
import { toQueryString } from "@/lib/query";
import { idParamSchema } from "@/lib/validations/admin";
import { gradeDetailQuerySchema } from "@/lib/validations/grading";
import { NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getAdminGradeDetail } from "@/server/services/grading/grades";

export const metadata: Metadata = {
  title: "Grade detail",
};

export default async function AdminGradeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const { studentId } = await params;
  const parsedParams = idParamSchema.safeParse({ id: studentId });
  if (!parsedParams.success) notFound();
  const search = await searchParams;
  const parsedQuery = gradeDetailQuerySchema.safeParse({
    assignmentId:
      typeof search.assignmentId === "string" ? search.assignmentId : "",
  });
  if (!parsedQuery.success) redirect("/admin/grades");

  let data: Awaited<ReturnType<typeof getAdminGradeDetail>>;
  try {
    data = await getAdminGradeDetail(
      parsedParams.data.id,
      parsedQuery.data.assignmentId,
    );
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const { student, assignment, grade, questions, submissions } = data;
  const questionLabel = new Map(
    questions.map((question) => [
      question.assignmentQuestionId,
      `Q${question.order}. ${question.problem.title}`,
    ]),
  );

  return (
    <>
      <BackLink
        href={`/admin/grades${toQueryString({ assignmentId: assignment.id })}`}
        label="Back to grades"
      />
      <PageHeader
        title={`${student.user.name} — ${assignment.title}`}
        description={`${student.studentId}${student.rollNumber ? ` · ${student.rollNumber}` : ""} · ${assignment.lab.name} (${assignment.lab.code})`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={grade.status} />
            {grade.isLate && <Badge variant="warning">Late</Badge>}
            {grade.adjusted && <Badge variant="info">Adjusted</Badge>}
            <Button asChild size="sm" variant="outline">
              <Link href={`/admin/assignments/${assignment.id}`}>
                Assignment details
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link
                href={`/admin/grades${toQueryString({ assignmentId: assignment.id, labId: assignment.labId })}`}
              >
                Same assignment
              </Link>
            </Button>
          </div>
        }
      />

      <div className="space-y-6">
        {grade.isFinalized && (
          <Alert variant="warning">
            <ShieldAlert />
            <AlertDescription>
              <p className="font-medium text-foreground">
                Super-admin override mode
              </p>
              <p className="mt-1 text-xs leading-relaxed">
                This grade is finalized. Adjusting marks, updating feedback, or
                recalculating requires an override reason (minimum 5
                characters) and is recorded in the audit log with the previous
                marks, updated marks, actor, and timestamp.
              </p>
            </AlertDescription>
          </Alert>
        )}

        {!grade.id && (
          <Alert variant="info">
            <AlertDescription>
              No grade record exists yet for this student on this assignment.
              You can still adjust marks to create a manual grade record within
              the assignment maximum.
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Award className="size-4 text-primary" />
                Grade summary
              </CardTitle>
              <CardDescription>
                Automatic score, final score, status, feedback, and finalizing
                actor across all labs.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Student", value: student.user.name },
                  { label: "Email", value: student.user.email },
                  {
                    label: "Batch",
                    value: student.batch
                      ? `${student.batch.code} — ${student.batch.name}`
                      : "Not assigned",
                  },
                  {
                    label: "Status",
                    value:
                      grade.status === "REVIEWED"
                        ? "Finalized and visible to student"
                        : grade.status === "NEEDS_REVIEW"
                          ? "Needs review / draft feedback hidden from student"
                          : grade.status === "AUTO_GRADED"
                            ? "Automatically graded, not finalized"
                            : "Pending",
                  },
                  {
                    label: "Automatic marks",
                    value: `${grade.autoScore} / ${assignment.totalPoints} (${grade.autoPercentage}%)`,
                  },
                  {
                    label: "Final marks",
                    value: `${grade.finalScore} / ${assignment.totalPoints} (${grade.percentage}%)`,
                  },
                  {
                    label: "Late submission",
                    value: grade.isLate ? "Yes" : "No",
                  },
                  {
                    label: "Finalized by",
                    value: grade.gradedBy
                      ? `${grade.gradedBy.name} (${grade.gradedBy.role})`
                      : "Not finalized",
                  },
                  {
                    label: "Finalized at",
                    value: formatDateTime(grade.finalizedAt),
                  },
                  {
                    label: "Overall feedback",
                    value: grade.feedback || "No feedback yet",
                  },
                ]}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Assignment context</CardTitle>
              <CardDescription>
                Deadline, late policy, targeting, and submission counts.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Assignment", value: assignment.title },
                  {
                    label: "Lab",
                    value: `${assignment.lab.name} (${assignment.lab.code})`,
                  },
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
                    label: "Targeting",
                    value:
                      assignment.batches.length === 0
                        ? "Whole lab"
                        : `${assignment.batches.length} batch${
                            assignment.batches.length === 1 ? "" : "es"
                          }`,
                  },
                  {
                    label: "Submission attempts",
                    value: `${data.submissionCount} total · ${data.acceptedSubmissionCount} accepted`,
                  },
                ]}
              />
            </CardContent>
          </Card>
        </div>

        <GradeEditor
          mode="ADMIN"
          studentId={student.id}
          assignmentId={assignment.id}
          assignmentTotal={assignment.totalPoints}
          assignmentFinalScore={grade.finalScore}
          assignmentFeedback={grade.feedback}
          questions={questions.map((question) => ({
            id: question.assignmentQuestionId,
            order: question.order,
            title: question.problem.title,
            points: question.points,
            autoScore: question.autoScore,
            finalScore: question.finalScore,
            feedback: question.feedback,
          }))}
          isFinalized={grade.isFinalized}
        />

        <Card>
          <CardHeader>
            <CardTitle>Question breakdown</CardTitle>
            <CardDescription>
              Automatic and final marks, feedback, accepted work, and manual
              adjustments for each question.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {questions.length === 0 ? (
              <EmptyState
                icon={Award}
                title="No questions in this assignment"
                description="This assignment has no attached problems yet."
                className="py-6"
              />
            ) : (
              questions.map((question) => (
                <div
                  key={question.assignmentQuestionId}
                  className="rounded-lg border p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        <span className="mr-1.5 text-muted-foreground">
                          Q{question.order}.
                        </span>
                        {question.problem.title}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {question.points} points · Auto {question.autoScore} ·
                        Final {question.finalScore}
                        {question.adjusted ? " · Adjusted" : ""} ·{" "}
                        {question.attempts} attempt
                        {question.attempts === 1 ? "" : "s"} ·{" "}
                        {question.acceptedAttempts} accepted
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {question.acceptedSubmissionId && (
                        <Badge variant="success">Accepted submission</Badge>
                      )}
                      {question.latestSubmission && (
                        <Badge variant="outline">
                          Latest {formatDateTime(question.latestSubmission.submittedAt)}
                        </Badge>
                      )}
                    </div>
                  </div>
                  {question.feedback && (
                    <p className="mt-2 rounded-md bg-muted/40 p-2.5 text-xs text-muted-foreground whitespace-pre-wrap">
                      {question.feedback}
                    </p>
                  )}
                  {question.adjustments.length > 0 && (
                    <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                      {question.adjustments.map((adjustment) => (
                        <p key={adjustment.id}>
                          {adjustment.previousScore} → {adjustment.newScore} by{" "}
                          {adjustment.adjustedBy.name} on{" "}
                          {formatDateTime(adjustment.createdAt)} —{" "}
                          {adjustment.reason}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <History className="size-4 text-primary" />
              Marks adjustment history
            </CardTitle>
            <CardDescription>
              Append-only manual adjustments with previous marks, updated
              marks, reason, actor, and timestamp.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {grade.adjustments.length === 0 ? (
              <EmptyState
                icon={History}
                title="No manual adjustments"
                description="This grade has only automatic marks so far."
                className="py-6"
              />
            ) : (
              <TableShell>
                <TableHead
                  columns={[
                    "Scope",
                    "Previous",
                    "Updated",
                    "Reason",
                    "Adjusted by",
                    "When",
                  ]}
                />
                <tbody className="divide-y">
                  {grade.adjustments.map((adjustment) => (
                    <tr key={adjustment.id} className="align-top">
                      <td className="px-4 py-3 text-xs text-foreground">
                        {adjustment.scope === "ASSIGNMENT"
                          ? "Assignment total"
                          : (questionLabel.get(
                              adjustment.assignmentQuestionId ?? "",
                            ) ?? "Question")}
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {adjustment.previousScore}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium tabular-nums">
                        {adjustment.newScore}
                      </td>
                      <td className="max-w-72 px-4 py-3 text-xs text-muted-foreground">
                        {adjustment.reason}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {adjustment.adjustedBy.name} (
                        {adjustment.adjustedBy.role})
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {formatDateTime(adjustment.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <SquareTerminal className="size-4 text-primary" />
              Submission attempts
            </CardTitle>
            <CardDescription>
              Assignment-linked submissions for this student, newest first.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {submissions.length === 0 ? (
              <EmptyState
                icon={SquareTerminal}
                title="No submissions yet"
                description="This student has not submitted any question in this assignment."
                className="py-6"
              />
            ) : (
              <TableShell>
                <TableHead
                  columns={[
                    "Problem",
                    "Status",
                    "Language",
                    "Submitted",
                    "Tests",
                    "Attempt",
                  ]}
                />
                <tbody className="divide-y">
                  {submissions.map((submission) => (
                    <tr key={submission.id} className="align-top">
                      <td className="px-4 py-3 text-xs text-foreground">
                        {questionLabel.get(
                          submission.assignmentQuestionId ?? "",
                        ) ?? "Question"}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={submission.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {formatLanguage(submission.language)}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {formatDateTime(submission.submittedAt)}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                        {submission.totalTests
                          ? `${submission.passedTests ?? 0}/${submission.totalTests}`
                          : "—"}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground tabular-nums">
                        #{submission.attemptNumber}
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
