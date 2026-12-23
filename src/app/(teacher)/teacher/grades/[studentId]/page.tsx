import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Award, History, SquareTerminal } from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { GradeEditor } from "@/components/grading/grade-editor";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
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
import { getTeacherGradeDetail } from "@/server/services/grading/grades";
import { isNoActiveLabError } from "@/server/services/teaching/shared";

export const metadata: Metadata = {
  title: "Grade detail",
};

export default async function TeacherGradeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("TEACHER");
  const { studentId } = await params;
  const parsedParams = idParamSchema.safeParse({ id: studentId });
  if (!parsedParams.success) notFound();
  const search = await searchParams;
  const rawQuery = {
    assignmentId:
      typeof search.assignmentId === "string" ? search.assignmentId : "",
  };
  const parsedQuery = gradeDetailQuerySchema.safeParse(rawQuery);
  if (!parsedQuery.success) redirect("/teacher/grades");

  let data: Awaited<ReturnType<typeof getTeacherGradeDetail>>;
  try {
    data = await getTeacherGradeDetail(
      user.id,
      parsedParams.data.id,
      parsedQuery.data.assignmentId,
    );
  } catch (error) {
    if (isNoActiveLabError(error)) {
      return (
        <>
          <PageHeader
            title="Grade detail"
            description="Review marks, feedback, and grading history for an assigned student."
          />
          <NoActiveLabNotice />
        </>
      );
    }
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
  const submissionsHref = `/teacher/submissions${toQueryString({
    studentId: student.id,
    assignmentId: assignment.id,
  })}`;

  return (
    <>
      <BackLink
        href={`/teacher/grades${toQueryString({ assignmentId: assignment.id })}`}
        label="Back to gradebook"
      />
      <PageHeader
        title={`${student.user.name} — ${assignment.title}`}
        description={`${student.studentId}${student.rollNumber ? ` · ${student.rollNumber}` : ""} · ${data.lab.name} (${data.lab.code})`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={grade.status} />
            {grade.isLate && <Badge variant="warning">Late</Badge>}
            {grade.adjusted && <Badge variant="info">Adjusted</Badge>}
            <Button asChild size="sm" variant="outline">
              <Link href={submissionsHref}>
                <SquareTerminal className="size-4" />
                Submission history
              </Link>
            </Button>
          </div>
        }
      />

      <div className="space-y-6">
        {!grade.id && (
          <Alert variant="info">
            <AlertDescription>
              No grade record exists yet for this student on this assignment.
              The student has not submitted or the grade has not been computed.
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
                Automatic score comes from accepted submissions and assignment
                late policy. Final score reflects the latest manual adjustment
                or the sum of question final scores.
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
                Deadline, late policy, and targeted batches for this assignment.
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
          mode="TEACHER"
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
              Automatic and final marks, feedback, and accepted work for each
              assignment question.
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
                <div key={question.assignmentQuestionId} className="rounded-lg border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        <span className="mr-1.5 text-muted-foreground">
                          Q{question.order}.
                        </span>
                        <Link
                          href={`/teacher/problems/${question.problem.id}`}
                          className="hover:underline"
                        >
                          {question.problem.title}
                        </Link>
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {question.points} points · Auto{" "}
                        {question.autoScore} · Final {question.finalScore}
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
                        <Button asChild size="sm" variant="outline">
                          <Link
                            href={`/teacher/submissions/${question.latestSubmission.id}`}
                          >
                            Latest attempt
                          </Link>
                        </Button>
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
              marks, reason, actor, and timestamp. Automatic calculations are
              tracked separately in the grade summary.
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
                          : (questionLabel.get(adjustment.assignmentQuestionId ?? "") ??
                            "Question")}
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
                        {adjustment.adjustedBy.name} ({adjustment.adjustedBy.role})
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
            <CardTitle>Submission attempts</CardTitle>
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
                    "Details",
                  ]}
                />
                <tbody className="divide-y">
                  {submissions.map((submission) => {
                    const label =
                      questionLabel.get(submission.assignmentQuestionId ?? "") ??
                      "Question";
                    return (
                      <tr key={submission.id} className="align-top">
                        <td className="px-4 py-3 text-xs text-foreground">
                          {label}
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
                        <td className="px-4 py-3">
                          <Link
                            href={`/teacher/submissions/${submission.id}`}
                            className="text-xs font-medium text-primary hover:underline"
                          >
                            Review
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableShell>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
