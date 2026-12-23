import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Award, CalendarClock, ClipboardList } from "lucide-react";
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
import { formatDateTime, formatDifficulty } from "@/lib/format";
import { idParamSchema } from "@/lib/validations/admin";
import { AppError, NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getStudentAssignmentDetail } from "@/server/services/student/assignments";

export const metadata: Metadata = {
  title: "Assignment detail",
};

export default async function StudentAssignmentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireRole("STUDENT");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();

  let assignment: Awaited<ReturnType<typeof getStudentAssignmentDetail>>;
  try {
    assignment = await getStudentAssignmentDetail(user.id, parsed.data.id);
  } catch (error) {
    if (
      error instanceof AppError &&
      error.code === "STUDENT_PROFILE_MISSING"
    ) {
      return (
        <>
          <BackLink href="/student/assignments" label="Back to assignments" />
          <PageHeader
            title="Assignment detail"
            description="Assignment targeted to your lab and batch."
          />
          <StudentProfileMissingNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  return (
    <>
      <BackLink href="/student/assignments" label="Back to assignments" />
      <PageHeader
        title={assignment.title}
        description={assignment.description}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono">
              {assignment.lab.code}
            </Badge>
            {assignment.isPastDue ? (
              <Badge variant="warning">Past due</Badge>
            ) : assignment.isOpen ? (
              <Badge variant="success">Open</Badge>
            ) : (
              <Badge variant="info">Upcoming</Badge>
            )}
          </div>
        }
      />

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ClipboardList className="size-4 text-primary" />
              Assignment overview
            </CardTitle>
            <CardDescription>
              Deadlines, scoring, and instructions from your teacher.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DetailList
              items={[
                {
                  label: "Lab",
                  value: `${assignment.lab.name} (${assignment.lab.code})`,
                },
                {
                  label: "Course",
                  value: assignment.course
                    ? `${assignment.course.code} — ${assignment.course.name}`
                    : "No course linked",
                },
                {
                  label: "Starts at",
                  value: formatDateTime(assignment.startAt),
                },
                {
                  label: "Deadline",
                  value: formatDateTime(assignment.dueAt),
                },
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
                  label: "Published at",
                  value: formatDateTime(assignment.publishedAt),
                },
                {
                  label: "Instructions",
                  value: assignment.instructions || "No extra instructions",
                },
                {
                  label: "Question completion",
                  value: `${assignment.questionCompletion.accepted} accepted · ${assignment.questionCompletion.attempted} attempted of ${assignment.questionCompletion.total} question${
                    assignment.questionCompletion.total === 1 ? "" : "s"
                  }`,
                },
                {
                  label: "Evaluation",
                  value: assignment.evaluation
                    ? assignment.evaluation.marksVisible
                      ? "Finalized — marks and feedback available"
                      : "In progress — marks and feedback hidden until finalized"
                    : "No evaluation record yet",
                },
              ]}
            />
          </CardContent>
        </Card>

        {assignment.evaluation && !assignment.evaluation.marksVisible && (
          <Alert variant="info">
            <AlertDescription>
              Your evaluation for this assignment is{" "}
              {assignment.evaluation.status === "NEEDS_REVIEW"
                ? "under teacher review"
                : "awaiting evaluation"}
              . Marks, per-question scores, and feedback will appear here once
              your teacher finalizes it.
            </AlertDescription>
          </Alert>
        )}

        {assignment.evaluation?.marksVisible && (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1.5">
                  <CardTitle className="flex items-center gap-2">
                    <Award className="size-4 text-primary" />
                    Your evaluation
                  </CardTitle>
                  <CardDescription>
                    Finalized marks, feedback, and grade history for your own
                    submission.
                  </CardDescription>
                </div>
                <Badge variant="success">
                  {assignment.evaluation.finalScore} /{" "}
                  {assignment.evaluation.totalPoints}
                  {assignment.evaluation.percentage !== null
                    ? ` (${assignment.evaluation.percentage}%)`
                    : ""}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <DetailList
                items={[
                  {
                    label: "Final marks",
                    value: `${assignment.evaluation.finalScore} / ${assignment.evaluation.totalPoints} (${assignment.evaluation.percentage}%)`,
                  },
                  {
                    label: "Automatic marks",
                    value: `${assignment.evaluation.autoScore} / ${assignment.evaluation.totalPoints}`,
                  },
                  {
                    label: "Grading method",
                    value:
                      assignment.evaluation.gradingMethod === "MANUAL"
                        ? "Includes manual marks adjustment"
                        : "Automatic grading",
                  },
                  {
                    label: "Late submission",
                    value: assignment.evaluation.isLate ? "Yes" : "No",
                  },
                  {
                    label: "Finalized by",
                    value: assignment.evaluation.gradedByName || "—",
                  },
                  {
                    label: "Finalized at",
                    value: formatDateTime(assignment.evaluation.finalizedAt),
                  },
                  {
                    label: "Feedback",
                    value:
                      assignment.evaluation.feedback || "No feedback provided",
                  },
                ]}
              />
              {assignment.evaluation.history.length > 0 && (
                <div>
                  <p className="mb-2 text-xs font-medium text-muted-foreground">
                    Grade history
                  </p>
                  <div className="divide-y rounded-lg border">
                    {assignment.evaluation.history.map((entry, index) => (
                      <div
                        key={`${entry.type}-${index}-${entry.at}`}
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-xs"
                      >
                        <span className="flex items-center gap-2">
                          <Badge
                            variant={
                              entry.type === "AUTO" ? "info" : "warning"
                            }
                          >
                            {entry.type === "AUTO" ? "Automatic" : "Manual"}
                          </Badge>
                          <span className="text-foreground tabular-nums">
                            {"previousScore" in entry &&
                            entry.previousScore !== undefined
                              ? `${entry.previousScore} → ${entry.score}`
                              : `${entry.score}`}{" "}
                            marks
                          </span>
                        </span>
                        <span className="text-muted-foreground">
                          {formatDateTime(entry.at)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <Button asChild size="sm" variant="outline">
                <Link href={`/student/grades/${assignment.id}`}>
                  Open full evaluation
                </Link>
              </Button>
            </CardContent>
          </Card>
        )}

        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-foreground">
                Questions
              </h2>
              <p className="text-sm text-muted-foreground">
                Open a question in the coding workspace. Hidden test details are
                never shown.
              </p>
            </div>
            <Badge variant="outline">
              <CalendarClock className="size-3" />
              {formatDateTime(assignment.dueAt)}
            </Badge>
          </div>

          {assignment.questions.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="No questions in this assignment"
              description="Your teacher has not attached any problems to this assignment yet."
            />
          ) : (
            <div className="space-y-4">
              {assignment.questions.map((question) => (
                <Card key={question.id}>
                  <CardHeader className="space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <CardTitle className="text-base">
                        <span className="mr-2 text-muted-foreground">
                          Q{question.order}.
                        </span>
                        <Link
                          href={`/student/problems/${question.problem.slug}?assignmentId=${assignment.id}`}
                          className="hover:underline"
                        >
                          {question.problem.title}
                        </Link>
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={question.problem.difficulty} />
                        <StatusBadge status={question.completion.status} />
                      </div>
                    </div>
                    <CardDescription>
                      {question.problem.description}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                      <span>{question.points} points</span>
                      <span>
                        Difficulty:{" "}
                        {formatDifficulty(question.problem.difficulty)}
                      </span>
                      <span>
                        Time limit: {question.problem.timeLimitMs} ms
                      </span>
                      <span>
                        Memory limit: {question.problem.memoryLimitKb} KB
                      </span>
                      <span>
                        {question.problem.testCases.length} sample test
                        {question.problem.testCases.length === 1 ? "" : "s"} ·{" "}
                        {question.problem.hiddenTestCount} hidden test
                        {question.problem.hiddenTestCount === 1 ? "" : "s"}
                      </span>
                      <span>
                        Attempts: {question.completion.attempts} · Accepted:{" "}
                        {question.completion.acceptedAttempts}
                      </span>
                    </div>
                    {question.evaluation?.marksVisible && (
                      <div className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">
                        <p className="font-medium text-foreground">
                          Marks: {question.evaluation.finalScore} /{" "}
                          {question.points}
                          {question.evaluation.adjusted &&
                          question.evaluation.autoScore !== null
                            ? ` (automatic ${question.evaluation.autoScore})`
                            : ""}
                        </p>
                        {question.evaluation.feedback && (
                          <p className="mt-1 whitespace-pre-wrap">
                            {question.evaluation.feedback}
                          </p>
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <Button asChild size="sm">
                        <Link
                          href={`/student/problems/${question.problem.slug}?assignmentId=${assignment.id}`}
                        >
                          Open workspace
                        </Link>
                      </Button>
                      <Button asChild size="sm" variant="outline">
                        <Link href={`/student/problems/${question.problem.slug}`}>
                          Practice mode
                        </Link>
                      </Button>
                      {question.completion.latestSubmission && (
                        <Button asChild size="sm" variant="ghost">
                          <Link
                            href={`/student/submissions/${question.completion.latestSubmission.id}`}
                          >
                            Latest submission
                          </Link>
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
