import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Braces, Code2, Lock, Pencil } from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { ProblemForm } from "@/components/teaching/problem-form";
import { TestCaseManager } from "@/components/teaching/problem-cases";
import { ProblemLifecyclePanel } from "@/components/teaching/problem-panels";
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
import {
  formatDateTime,
  formatDifficulty,
  formatLanguage,
} from "@/lib/format";
import { idParamSchema } from "@/lib/validations/admin";
import { NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getTeacherProblemDetail } from "@/server/services/teaching/problems";
import { isNoActiveLabError } from "@/server/services/teaching/shared";

export const metadata: Metadata = {
  title: "Problem detail",
};

export default async function TeacherProblemDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireRole("TEACHER");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();

  let problem: Awaited<ReturnType<typeof getTeacherProblemDetail>> | null = null;
  try {
    problem = await getTeacherProblemDetail(user.id, parsed.data.id);
  } catch (error) {
    if (isNoActiveLabError(error)) {
      return (
        <>
          <BackLink href="/teacher/problems" label="Back to question bank" />
          <PageHeader title="Problem detail" description="Problem in your selected lab question bank." />
          <NoActiveLabNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  if (!problem) notFound();

  const activeAssignmentCount = problem.assignments.filter((assignment) =>
    ["DRAFT", "PUBLISHED"].includes(assignment.status),
  ).length;
  const totalAssignmentCount = problem.assignments.length;

  return (
    <>
      <BackLink href="/teacher/problems" label="Back to question bank" />
      <PageHeader
        title={problem.title}
        description={`Reusable lab problem in ${problem.lab?.name ?? "the public bank"} (${problem.lab?.code ?? "public"}).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={problem.difficulty} />
            <StatusBadge status={problem.status} />
            {problem.isLocked && (
              <Badge variant="outline" className="gap-1">
                <Lock className="size-3" />
                Locked
              </Badge>
            )}
          </div>
        }
      />

      <div className="space-y-6">
        {problem.isLocked && (
          <Alert variant="info">
            <Lock />
            <AlertDescription>
              <p className="font-medium text-foreground">
                This problem is locked for teacher edits.
              </p>
              <p className="mt-1 text-xs">
                {problem.lockReasons.join(" · ")}. Published problems and
                problems used in published assignments cannot be modified by
                teachers; only a Super Admin can apply an audited override.
              </p>
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Braces className="size-4 text-primary" />
                  Problem statement
                </CardTitle>
                <CardDescription>
                  Statement, input/output format, constraints, and execution
                  limits.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <DetailList
                  items={[
                    { label: "Slug", value: problem.slug },
                    {
                      label: "Lab",
                      value: problem.lab
                        ? `${problem.lab.name} (${problem.lab.code})`
                        : "Public",
                    },
                    { label: "Difficulty", value: formatDifficulty(problem.difficulty) },
                    { label: "Visibility", value: problem.visibility },
                    { label: "Time limit", value: `${problem.timeLimitMs} ms` },
                    {
                      label: "Memory limit",
                      value: `${problem.memoryLimitKb} KB`,
                    },
                    { label: "Created by", value: problem.createdBy.name },
                    { label: "Created", value: formatDateTime(problem.createdAt) },
                    { label: "Updated", value: formatDateTime(problem.updatedAt) },
                  ]}
                />
                <ProblemTextSection title="Description" body={problem.description} />
                {problem.inputFormat && (
                  <ProblemTextSection title="Input format" body={problem.inputFormat} />
                )}
                {problem.outputFormat && (
                  <ProblemTextSection title="Output format" body={problem.outputFormat} />
                )}
                {problem.constraints && (
                  <ProblemTextSection title="Constraints" body={problem.constraints} />
                )}
              </CardContent>
            </Card>

            {!problem.isLocked ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Pencil className="size-4 text-primary" />
                    Edit problem
                  </CardTitle>
                  <CardDescription>
                    Update the statement, limits, or starter code. Draft
                    problems remain editable until they are published or used in
                    a published assignment.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <ProblemForm
                    mode="teacher"
                    apiBase="/api/v1/teacher"
                    detailBasePath="/teacher/problems"
                    problem={{
                      id: problem.id,
                      title: problem.title,
                      description: problem.description,
                      inputFormat: problem.inputFormat,
                      outputFormat: problem.outputFormat,
                      constraints: problem.constraints,
                      difficulty: problem.difficulty,
                      visibility: problem.visibility,
                      status: problem.status,
                      labId: problem.labId,
                      timeLimitMs: problem.timeLimitMs,
                      memoryLimitKb: problem.memoryLimitKb,
                      templates: problem.templates.map((template) => ({
                        language: template.language,
                        starterCode: template.starterCode,
                      })),
                      isLocked: problem.isLocked,
                    }}
                  />
                </CardContent>
              </Card>
            ) : (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Code2 className="size-4 text-primary" />
                    Starter code
                  </CardTitle>
                  <CardDescription>
                    Read-only templates for students.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {problem.templates.length === 0 ? (
                    <p className="rounded-lg border border-dashed bg-muted/30 px-4 py-5 text-center text-sm text-muted-foreground">
                      No starter templates recorded.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {problem.templates.map((template) => (
                        <div key={template.id} className="rounded-lg border">
                          <div className="flex items-center justify-between border-b bg-muted/30 px-3 py-2">
                            <span className="text-xs font-medium text-foreground">
                              {formatLanguage(template.language)}
                            </span>
                          </div>
                          <pre className="overflow-x-auto p-3 font-mono text-xs whitespace-pre-wrap text-foreground">
                            {template.starterCode}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            <TestCaseManager
              mode="teacher"
              apiBase="/api/v1/teacher"
              problemId={problem.id}
              locked={problem.isLocked}
              testCases={problem.testCases.map((testCase) => ({
                id: testCase.id,
                order: testCase.order,
                input: testCase.input,
                expectedOutput: testCase.expectedOutput,
                explanation: testCase.explanation,
                isHidden: testCase.isHidden,
              }))}
            />
          </div>

          <div className="space-y-6">
            <ProblemLifecyclePanel
              mode="teacher"
              apiBase="/api/v1/teacher"
              problemId={problem.id}
              listPath="/teacher/problems"
              status={problem.status}
              isLocked={problem.isLocked}
              activeAssignmentCount={activeAssignmentCount}
              totalAssignmentCount={totalAssignmentCount}
            />

            <Card>
              <CardHeader>
                <CardTitle>Used in assignments</CardTitle>
                <CardDescription>
                  Assignments that reference this problem.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {problem.assignments.length === 0 ? (
                  <p className="rounded-lg border border-dashed bg-muted/30 px-3 py-4 text-xs text-muted-foreground">
                    This problem is not attached to any assignment yet.
                  </p>
                ) : (
                  <div className="divide-y rounded-lg border">
                    {problem.assignments.map((assignment) => (
                      <div
                        key={assignment.questionId}
                        className="flex items-center justify-between gap-3 p-3"
                      >
                        <Link
                          href={`/teacher/assignments/${assignment.assignmentId}`}
                          className="text-sm font-medium text-foreground hover:underline"
                        >
                          {assignment.title}
                        </Link>
                        <StatusBadge status={assignment.status} />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}

function ProblemTextSection({ title, body }: { title: string; body: string }) {
  return (
    <div>
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground">
        {body}
      </p>
    </div>
  );
}
