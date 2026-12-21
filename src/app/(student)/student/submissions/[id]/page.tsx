import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Code2, Lock, SquareTerminal, TriangleAlert } from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { DetailList } from "@/components/shared/detail-list";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { StudentProfileMissingNotice } from "@/components/student/student-notices";
import { SubmissionAutoRefresh } from "@/components/student/submission-auto-refresh";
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
import { idParamSchema } from "@/lib/validations/admin";
import { AppError, NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getStudentSubmissionDetail } from "@/server/services/student/submissions";

export const metadata: Metadata = {
  title: "Submission detail",
};

type SubmissionDetail = Awaited<ReturnType<typeof getStudentSubmissionDetail>>;
type SubmissionResultView = SubmissionDetail["results"][number];

function isHiddenResult(result: SubmissionResultView): boolean {
  return (
    !("testCaseId" in result) &&
    !("stdout" in result) &&
    !("stderr" in result)
  );
}

function OutputBlock({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
      <pre className="max-h-72 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
        {value}
      </pre>
    </div>
  );
}

export default async function StudentSubmissionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireRole("STUDENT");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();

  let submission: SubmissionDetail;
  try {
    submission = await getStudentSubmissionDetail(user.id, parsed.data.id);
  } catch (error) {
    if (
      error instanceof AppError &&
      error.code === "STUDENT_PROFILE_MISSING"
    ) {
      return (
        <>
          <BackLink href="/student/submissions" label="Back to submissions" />
          <PageHeader
            title="Submission detail"
            description="Your own run or graded submission."
          />
          <StudentProfileMissingNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const workspaceHref = submission.assignment
    ? `/student/problems/${submission.problem.slug}?assignmentId=${submission.assignment.id}`
    : `/student/problems/${submission.problem.slug}`;

  return (
    <>
      <BackLink href="/student/submissions" label="Back to submissions" />
      <PageHeader
        title={`${submission.problem.title} submission`}
        description={`${submission.isRunOnly ? "Practice run" : "Graded submission"} · ${formatLanguage(submission.language)} · submitted ${formatDateTime(submission.submittedAt)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={submission.isRunOnly ? "outline" : "info"}>
              {submission.isRunOnly ? "Run" : "Submit"}
            </Badge>
            <StatusBadge status={submission.status} />
          </div>
        }
      />

      <div className="space-y-6">
        <SubmissionAutoRefresh status={submission.status} />

        {submission.status === "SYSTEM_ERROR" && (
          <Alert variant="warning">
            <TriangleAlert />
            <AlertDescription>
              The judging service could not complete this submission. Internal
              failure details are hidden; try running or submitting again.
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <SquareTerminal className="size-4 text-primary" />
                  Verdict and metrics
                </CardTitle>
                <CardDescription>
                  Evaluation summary for this submission.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <DetailList
                  items={[
                    {
                      label: "Problem",
                      value: (
                        <Link
                          href={`/student/problems/${submission.problem.slug}`}
                          className="text-primary hover:underline"
                        >
                          {submission.problem.title}
                        </Link>
                      ),
                    },
                    {
                      label: "Assignment",
                      value: submission.assignment ? (
                        <Link
                          href={`/student/assignments/${submission.assignment.id}`}
                          className="text-primary hover:underline"
                        >
                          {submission.assignment.title} (Q
                          {submission.assignment.order} ·{" "}
                          {submission.assignment.points} pts)
                        </Link>
                      ) : (
                        "Practice / no assignment context"
                      ),
                    },
                    {
                      label: "Language",
                      value: formatLanguage(submission.language),
                    },
                    {
                      label: "Kind",
                      value: submission.isRunOnly
                        ? "Run only (does not affect progress)"
                        : "Graded submission",
                    },
                    {
                      label: "Status",
                      value: <StatusBadge status={submission.status} />,
                    },
                    {
                      label: "Submitted",
                      value: formatDateTime(submission.submittedAt),
                    },
                    {
                      label: "Completed",
                      value: formatDateTime(submission.completedAt),
                    },
                    {
                      label: "Tests passed",
                      value: `${submission.passedTests ?? "—"} / ${submission.totalTests ?? "—"}`,
                    },
                    {
                      label: "Execution time",
                      value:
                        submission.executionTimeMs !== null
                          ? `${submission.executionTimeMs} ms`
                          : "—",
                    },
                    {
                      label: "Memory",
                      value:
                        submission.memoryKb !== null
                          ? `${submission.memoryKb} KB`
                          : "—",
                    },
                  ]}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Code2 className="size-4 text-primary" />
                  Test results
                </CardTitle>
                <CardDescription>
                  Visible test outputs are shown for sample tests. Hidden tests
                  expose only verdict, time, and memory.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {submission.compileOutput &&
                  submission.status !== "SYSTEM_ERROR" && (
                    <OutputBlock
                      label="Compiler output"
                      value={submission.compileOutput}
                    />
                  )}

                {submission.isRunOnly &&
                  submission.status !== "SYSTEM_ERROR" && (
                    <div className="space-y-3">
                      {submission.customInput !== null && (
                        <OutputBlock
                          label="Custom input"
                          value={submission.customInput}
                        />
                      )}
                      {submission.stdout !== null && (
                        <OutputBlock
                          label="Standard output"
                          value={submission.stdout}
                        />
                      )}
                      {submission.stderr !== null && (
                        <OutputBlock
                          label="Standard error"
                          value={submission.stderr}
                        />
                      )}
                    </div>
                  )}

                {submission.results.length === 0 ? (
                  <p className="rounded-lg border border-dashed bg-muted/30 px-4 py-6 text-center text-sm text-muted-foreground">
                    {submission.status === "PENDING" ||
                    submission.status === "RUNNING"
                      ? "Per-test results will appear once judging completes."
                      : "No per-test results are available for this submission."}
                  </p>
                ) : (
                  submission.results.map((result) => {
                    const hidden = isHiddenResult(result);
                    return (
                      <div
                        key={result.order}
                        className="rounded-lg border p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 font-medium text-foreground">
                            {hidden && <Lock className="size-3.5" />}
                            {hidden
                              ? `Hidden test #${result.order}`
                              : `Test #${result.order}`}
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={result.verdict} />
                            <span className="text-muted-foreground tabular-nums">
                              {result.executionTimeMs !== null
                                ? `${result.executionTimeMs} ms`
                                : "—"}{" "}
                              ·{" "}
                              {result.memoryKb !== null
                                ? `${result.memoryKb} KB`
                                : "—"}
                            </span>
                          </div>
                        </div>
                        {hidden ? (
                          <p className="mt-2 text-muted-foreground">
                            Hidden test input, expected output, and output
                            details are not available.
                          </p>
                        ) : (
                          <div className="mt-2 space-y-2">
                            {result.stdout !== null &&
                              result.stdout !== undefined && (
                                <OutputBlock
                                  label="Standard output"
                                  value={result.stdout}
                                />
                              )}
                            {result.stderr !== null &&
                              result.stderr !== undefined && (
                                <OutputBlock
                                  label="Standard error"
                                  value={result.stderr}
                                />
                              )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Code2 className="size-4 text-primary" />
                  Submitted source code
                </CardTitle>
                <CardDescription>
                  Your code for this submission.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
                  {submission.sourceCode}
                </pre>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Quick links</CardTitle>
                <CardDescription>
                  Continue working on this problem or review other submissions.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                <Button asChild size="sm">
                  <Link href={workspaceHref}>Open in workspace</Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href="/student/submissions">All submissions</Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href="/student/problems">All problems</Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
