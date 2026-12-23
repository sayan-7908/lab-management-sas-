import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Award, ClipboardList, History, TriangleAlert } from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { StudentProfileMissingNotice } from "@/components/student/student-notices";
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
import { formatDateTime } from "@/lib/format";
import { idParamSchema } from "@/lib/validations/admin";
import { AppError, NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getStudentGradeDetail } from "@/server/services/grading/student-grades";

export const metadata: Metadata = {
  title: "Assignment evaluation",
};

export default async function StudentGradeDetailPage({
  params,
}: {
  params: Promise<{ assignmentId: string }>;
}) {
  const user = await requireRole("STUDENT");
  const { assignmentId } = await params;
  const parsed = idParamSchema.safeParse({ id: assignmentId });
  if (!parsed.success) notFound();

  let data: Awaited<ReturnType<typeof getStudentGradeDetail>>;
  try {
    data = await getStudentGradeDetail(user.id, parsed.data.id);
  } catch (error) {
    if (error instanceof AppError && error.code === "STUDENT_PROFILE_MISSING") {
      return (
        <>
          <BackLink href="/student/grades" label="Back to my grades" />
          <PageHeader
            title="Assignment evaluation"
            description="Your marks, feedback, and grade history."
          />
          <StudentProfileMissingNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const { grade } = data;

  return (
    <>
      <BackLink href="/student/grades" label="Back to my grades" />
      <PageHeader
        title={grade.assignmentTitle}
        description={`${grade.lab.name} (${grade.lab.code})${
          grade.course ? ` · ${grade.course.code} — ${grade.course.name}` : ""
        }`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={grade.status} />
            {grade.marksVisible && grade.isLate && (
              <Badge variant="warning">Late submission</Badge>
            )}
            <Button asChild size="sm" variant="outline">
              <Link href={`/student/assignments/${grade.assignmentId}`}>
                <ClipboardList className="size-4" />
                Assignment
              </Link>
            </Button>
          </div>
        }
      />

      <div className="space-y-6">
        {!grade.marksVisible && (
          <Alert variant="info">
            <TriangleAlert />
            <AlertDescription>
              This evaluation is not finalized yet. Your teacher is still
              reviewing your work, so marks, per-question scores, and feedback
              are hidden until finalization.
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Award className="size-4 text-primary" />
                Evaluation summary
              </CardTitle>
              <CardDescription>
                Only your own result for this assignment is shown here.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Assignment", value: grade.assignmentTitle },
                  { label: "Deadline", value: formatDateTime(grade.dueAt) },
                  {
                    label: "Status",
                    value: grade.marksVisible
                      ? "Finalized"
                      : grade.status === "NEEDS_REVIEW"
                        ? "Under teacher review"
                        : "Awaiting evaluation",
                  },
                  {
                    label: "Final marks",
                    value:
                      grade.marksVisible && grade.finalScore !== null
                        ? `${grade.finalScore} / ${grade.totalPoints} (${grade.percentage}%)`
                        : "Hidden until finalized",
                  },
                  {
                    label: "Automatic marks",
                    value:
                      grade.marksVisible && grade.autoScore !== null
                        ? `${grade.autoScore} / ${grade.totalPoints}`
                        : "Hidden until finalized",
                  },
                  {
                    label: "Grading method",
                    value:
                      grade.gradingMethod === "MANUAL"
                        ? "Includes manual marks adjustment"
                        : grade.gradingMethod === "AUTO"
                          ? "Automatic grading"
                          : "Not finalized",
                  },
                  {
                    label: "Finalized by",
                    value: grade.marksVisible
                      ? grade.gradedByName || "—"
                      : "Hidden until finalized",
                  },
                  {
                    label: "Finalized at",
                    value: formatDateTime(grade.finalizedAt),
                  },
                  {
                    label: "Feedback",
                    value: grade.marksVisible
                      ? grade.feedback || "No feedback provided"
                      : "Hidden until finalized",
                  },
                ]}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <History className="size-4 text-primary" />
                Grade history
              </CardTitle>
              <CardDescription>
                Automatic grading and manual adjustments are tracked
                separately. Internal teacher notes are not shown.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {grade.history.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="No finalized history yet"
                  description="Your grade history will appear here once the evaluation is finalized."
                  className="py-6"
                />
              ) : (
                <div className="divide-y rounded-lg border">
                  {grade.history.map((entry, index) => (
                    <div
                      key={`${entry.type}-${index}-${entry.at}`}
                      className="flex flex-wrap items-center justify-between gap-2 p-3"
                    >
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={entry.type === "AUTO" ? "info" : "warning"}
                        >
                          {entry.type === "AUTO" ? "Automatic" : "Manual"}
                        </Badge>
                        <span className="text-sm text-foreground tabular-nums">
                          {"previousScore" in entry &&
                          entry.previousScore !== undefined
                            ? `${entry.previousScore} → ${entry.score}`
                            : `${entry.score}`}{" "}
                          marks
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTime(entry.at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Question breakdown</CardTitle>
            <CardDescription>
              Your attempts and per-question marks for this assignment. Hidden
              test cases are never shown.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {data.questions.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title="No questions in this assignment"
                description="This assignment has no attached questions."
                className="py-6"
              />
            ) : (
              data.questions.map((question) => (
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
                        <Link
                          href={`/student/problems/${question.problem.slug}?assignmentId=${grade.assignmentId}`}
                          className="hover:underline"
                        >
                          {question.problem.title}
                        </Link>
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {question.points} points · {question.attempts} attempt
                        {question.attempts === 1 ? "" : "s"} ·{" "}
                        {question.acceptedAttempts} accepted
                        {question.adjusted ? " · Manually adjusted" : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {question.finalScore !== null ? (
                        <Badge variant="success">
                          {question.finalScore} / {question.points}
                        </Badge>
                      ) : (
                        <Badge variant="muted">Marks pending</Badge>
                      )}
                      {question.acceptedAttempts > 0 && (
                        <Badge variant="success">Accepted</Badge>
                      )}
                    </div>
                  </div>
                  {grade.marksVisible && question.autoScore !== null && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Automatic marks: {question.autoScore} / {question.points}
                      {question.adjusted ? " (manual adjustment applied)" : ""}
                    </p>
                  )}
                  {grade.marksVisible && question.feedback && (
                    <p className="mt-2 rounded-md bg-muted/40 p-2.5 text-xs text-muted-foreground whitespace-pre-wrap">
                      {question.feedback}
                    </p>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
