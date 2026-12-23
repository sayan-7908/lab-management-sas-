import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Award, EyeOff, SquareTerminal } from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime, formatDifficulty, formatLanguage } from "@/lib/format";
import { parseQueryParams } from "@/lib/query";
import { idParamSchema } from "@/lib/validations/admin";
import { teacherSubmissionDetailQuerySchema } from "@/lib/validations/grading";
import { NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getTeacherSubmissionDetail } from "@/server/services/grading/teacher-submissions";
import { isNoActiveLabError } from "@/server/services/teaching/shared";

export const metadata: Metadata = {
  title: "Submission review",
};

export default async function TeacherSubmissionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("TEACHER");
  const parsedParams = idParamSchema.safeParse(await params);
  if (!parsedParams.success) notFound();
  const query = parseQueryParams(
    teacherSubmissionDetailQuerySchema,
    await searchParams,
  );

  let data: Awaited<ReturnType<typeof getTeacherSubmissionDetail>>;
  try {
    data = await getTeacherSubmissionDetail(
      user.id,
      parsedParams.data.id,
      query,
    );
  } catch (error) {
    if (isNoActiveLabError(error)) {
      return (
        <>
          <PageHeader
            title="Submission review"
            description="Review student code, verdicts, and permitted test results."
          />
          <NoActiveLabNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const { submission, comparison } = data;
  const assignment = submission.assignment;

  return (
    <>
      <BackLink href="/teacher/submissions" label="Back to submissions" />
      <PageHeader
        title={`${submission.problem.title} — ${submission.student.name}`}
        description={
          assignment
            ? `${assignment.title} · Question ${submission.question?.order ?? "?"} · ${submission.question?.points ?? 0} points`
            : "Practice submission"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={submission.status} />
            {submission.isLate && <Badge variant="warning">Late</Badge>}
            {submission.isLatestAccepted && (
              <Badge variant="success">Latest accepted</Badge>
            )}
            {assignment && (
              <Button asChild size="sm" variant="outline">
                <Link
                  href={`/teacher/grades/${submission.student.id}?assignmentId=${assignment.id}`}
                >
                  <Award className="size-4" />
                  Open grade
                </Link>
              </Button>
            )}
          </div>
        }
      />

      <div className="space-y-6">
        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Submission overview</CardTitle>
              <CardDescription>
                Student, assignment context, timestamps, and judge metadata.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  {
                    label: "Student",
                    value: `${submission.student.name} (${submission.student.studentId})${
                      submission.student.rollNumber
                        ? ` · ${submission.student.rollNumber}`
                        : ""
                    }`,
                  },
                  {
                    label: "Batch",
                    value: submission.student.batch
                      ? `${submission.student.batch.code} — ${submission.student.batch.name}`
                      : "Not assigned",
                  },
                  {
                    label: "Problem",
                    value: `${submission.problem.title} (${formatDifficulty(submission.problem.difficulty)})`,
                  },
                  {
                    label: "Assignment",
                    value: assignment
                      ? `${assignment.title} · Q${submission.question?.order ?? "?"} · ${submission.question?.points ?? 0} pts`
                      : "Practice mode",
                  },
                  {
                    label: "Language",
                    value: formatLanguage(submission.language),
                  },
                  {
                    label: "Kind",
                    value: submission.isRunOnly
                      ? "Custom run (not graded)"
                      : "Graded submission",
                  },
                  {
                    label: "Submitted at",
                    value: `${formatDateTime(submission.submittedAt)}${
                      submission.isLate ? " (late)" : ""
                    }`,
                  },
                  {
                    label: "Completed at",
                    value: formatDateTime(submission.completedAt),
                  },
                  {
                    label: "Execution",
                    value: `${
                      submission.executionTimeMs !== null
                        ? `${submission.executionTimeMs} ms`
                        : "—"
                    } · ${
                      submission.memoryKb !== null
                        ? `${submission.memoryKb} KB`
                        : "—"
                    }`,
                  },
                  {
                    label: "Tests passed",
                    value: submission.totalTests
                      ? `${submission.passedTests ?? 0}/${submission.totalTests}`
                      : "No test results",
                  },
                  {
                    label: "Latest accepted attempt",
                    value: submission.latestAcceptedSubmissionId
                      ? submission.isLatestAccepted
                        ? "This submission"
                        : "Another attempt is the latest accepted"
                      : "No accepted attempt yet",
                  },
                ]}
              />
              {assignment && submission.grade && (
                <div className="mt-4 rounded-lg border bg-muted/20 p-3 text-xs text-muted-foreground">
                  Current assignment grade:{" "}
                  <StatusBadge status={submission.grade.status} />{" "}
                  <span className="ml-1 font-medium text-foreground tabular-nums">
                    {submission.grade.finalScore} marks
                  </span>{" "}
                  (auto {submission.grade.autoScore})
                  {submission.grade.finalizedAt
                    ? ` · finalized ${formatDateTime(submission.grade.finalizedAt)}`
                    : ""}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Attempt history</CardTitle>
              <CardDescription>
                All attempts by this student for this problem in the same
                assignment context, newest first. Compare any attempt with the
                current one.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {submission.attempts.length === 0 ? (
                <EmptyState
                  icon={SquareTerminal}
                  title="No attempts recorded"
                  description="Attempt tracking is empty for this problem context."
                  className="py-6"
                />
              ) : (
                <div className="divide-y rounded-lg border">
                  {submission.attempts.map((attempt, index) => (
                    <div
                      key={attempt.id}
                      className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/teacher/submissions/${attempt.id}`}
                            className="text-sm font-medium text-foreground hover:underline"
                          >
                            Attempt #{submission.attempts.length - index}
                          </Link>
                          <StatusBadge status={attempt.status} />
                          {attempt.isRunOnly && (
                            <Badge variant="outline">Custom run</Badge>
                          )}
                          {attempt.id ===
                            submission.latestAcceptedSubmissionId && (
                            <Badge variant="success">Latest accepted</Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {formatLanguage(attempt.language)} ·{" "}
                          {formatDateTime(attempt.submittedAt)}
                          {attempt.totalTests
                            ? ` · ${attempt.passedTests ?? 0}/${attempt.totalTests} tests`
                            : ""}
                        </p>
                      </div>
                      {attempt.id !== submission.id && (
                        <Button asChild size="sm" variant="outline">
                          <Link
                            href={`/teacher/submissions/${submission.id}?compareId=${attempt.id}`}
                          >
                            Compare
                          </Link>
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Source code</CardTitle>
              <CardDescription>
                Submitted source for {formatLanguage(submission.language)}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {submission.isRunOnly && submission.customInput && (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                    Custom input
                  </p>
                  <pre className="max-h-40 overflow-auto rounded-lg border bg-muted/30 p-3 text-xs">
                    {submission.customInput}
                  </pre>
                </div>
              )}
              <pre className="max-h-[520px] overflow-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs leading-relaxed">
                {submission.sourceCode}
              </pre>
              {submission.compileOutput && (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                    Compiler output
                  </p>
                  <pre className="max-h-48 overflow-auto rounded-lg border bg-muted/30 p-3 text-xs whitespace-pre-wrap">
                    {submission.compileOutput}
                  </pre>
                </div>
              )}
              {submission.isRunOnly && submission.stdout && (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                    Custom run output
                  </p>
                  <pre className="max-h-48 overflow-auto rounded-lg border bg-muted/30 p-3 text-xs whitespace-pre-wrap">
                    {submission.stdout}
                  </pre>
                </div>
              )}
              {submission.isRunOnly && submission.stderr && (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-muted-foreground">
                    Custom run error output
                  </p>
                  <pre className="max-h-48 overflow-auto rounded-lg border bg-destructive/10 p-3 text-xs whitespace-pre-wrap">
                    {submission.stderr}
                  </pre>
                </div>
              )}
              {!submission.isRunOnly && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <EyeOff className="size-3.5" />
                  Graded suite stdout/stderr is withheld to protect hidden test
                  output.
                </p>
              )}
            </CardContent>
          </Card>

          {comparison ? (
            <Card>
              <CardHeader>
                <CardTitle>Comparison attempt</CardTitle>
                <CardDescription>
                  Same student,{" "}
                  {formatLanguage(comparison.language)} ·{" "}
                  {formatDateTime(comparison.submittedAt)} ·{" "}
                  <Link
                    href={`/teacher/submissions/${comparison.id}`}
                    className="text-primary hover:underline"
                  >
                    Open compared attempt
                  </Link>
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={comparison.status} />
                  {comparison.isLatestAccepted && (
                    <Badge variant="success">Latest accepted</Badge>
                  )}
                  <Badge variant="outline">
                    {comparison.totalTests
                      ? `${comparison.passedTests ?? 0}/${comparison.totalTests} tests`
                      : "No test results"}
                  </Badge>
                  <Button asChild size="sm" variant="ghost">
                    <Link href={`/teacher/submissions/${submission.id}`}>
                      Clear comparison
                    </Link>
                  </Button>
                </div>
                <pre className="max-h-[520px] overflow-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs leading-relaxed">
                  {comparison.sourceCode}
                </pre>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>Result details</CardTitle>
                <CardDescription>
                  Only sample test details are shown. Hidden test inputs,
                  expected outputs, and hidden per-test output are never
                  serialized for review.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <EmptyState
                  icon={SquareTerminal}
                  title="Select an attempt to compare"
                  description="Use the Compare action in the attempt history to review source code side by side with another attempt from the same student."
                  className="py-6"
                />
              </CardContent>
            </Card>
          )}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Test results</CardTitle>
            <CardDescription>
              {submission.results.length === 0
                ? "No per-test results were recorded for this execution."
                : `${submission.results.length} test result${submission.results.length === 1 ? "" : "s"}. Hidden tests show verdict and resource usage only.`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {submission.results.length === 0 ? (
              <EmptyState
                icon={SquareTerminal}
                title="No test results"
                description="Runs and submissions that did not reach judging have no per-test rows."
                className="py-6"
              />
            ) : (
              <div className="space-y-4">
                {submission.results.map((result) => (
                  <div
                    key={result.id}
                    className="rounded-lg border p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-foreground">
                          Test {result.order}
                        </p>
                        {result.isHidden ? (
                          <Badge variant="outline">
                            <EyeOff className="size-3" />
                            Hidden test
                          </Badge>
                        ) : (
                          <Badge variant="info">Sample test</Badge>
                        )}
                        <StatusBadge status={result.verdict} />
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {result.executionTimeMs !== null
                          ? `${result.executionTimeMs} ms`
                          : "—"}{" "}
                        ·{" "}
                        {result.memoryKb !== null
                          ? `${result.memoryKb} KB`
                          : "—"}
                      </p>
                    </div>
                    {!result.isHidden && (
                      <div className="mt-3 grid gap-3 lg:grid-cols-2">
                        <div>
                          <p className="mb-1 text-xs font-medium text-muted-foreground">
                            Input
                          </p>
                          <pre className="max-h-40 overflow-auto rounded-md border bg-muted/30 p-2.5 text-xs whitespace-pre-wrap">
                            {result.input ?? ""}
                          </pre>
                        </div>
                        <div>
                          <p className="mb-1 text-xs font-medium text-muted-foreground">
                            Expected output
                          </p>
                          <pre className="max-h-40 overflow-auto rounded-md border bg-muted/30 p-2.5 text-xs whitespace-pre-wrap">
                            {result.expectedOutput ?? ""}
                          </pre>
                        </div>
                        <div>
                          <p className="mb-1 text-xs font-medium text-muted-foreground">
                            Actual output
                          </p>
                          <pre className="max-h-40 overflow-auto rounded-md border bg-muted/30 p-2.5 text-xs whitespace-pre-wrap">
                            {result.stdout ?? ""}
                          </pre>
                        </div>
                        <div>
                          <p className="mb-1 text-xs font-medium text-muted-foreground">
                            Error output
                          </p>
                          <pre className="max-h-40 overflow-auto rounded-md border bg-muted/30 p-2.5 text-xs whitespace-pre-wrap">
                            {result.stderr ?? ""}
                          </pre>
                        </div>
                        {result.explanation && (
                          <p className="text-xs text-muted-foreground lg:col-span-2">
                            {result.explanation}
                          </p>
                        )}
                      </div>
                    )}
                    {result.isHidden && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <EyeOff className="size-3.5" />
                        Hidden test input, expected output, and per-test output
                        are not available for review.
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
