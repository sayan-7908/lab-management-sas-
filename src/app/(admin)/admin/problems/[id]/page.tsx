import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Braces, Lock, Pencil, ShieldAlert } from "lucide-react";
import { BackLink } from "@/components/admin/back-link";
import { ProblemForm } from "@/components/teaching/problem-form";
import { TestCaseManager } from "@/components/teaching/problem-cases";
import { ProblemLifecyclePanel } from "@/components/teaching/problem-panels";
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
import { getAdminProblemDetail } from "@/server/services/teaching/problems";

export const metadata: Metadata = {
  title: "Problem detail",
};

export default async function AdminProblemDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRole("SUPER_ADMIN");
  const parsed = idParamSchema.safeParse(await params);
  if (!parsed.success) notFound();

  let problem: Awaited<ReturnType<typeof getAdminProblemDetail>> | null = null;
  try {
    problem = await getAdminProblemDetail(parsed.data.id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  if (!problem) notFound();

  const activeAssignmentCount = problem.assignments.filter((assignment) =>
    ["DRAFT", "PUBLISHED"].includes(assignment.status),
  ).length;
  const totalAssignmentCount = problem.assignments.length;
  const isLocked = problem.isLocked;

  return (
    <>
      <BackLink href="/admin/problems" label="Back to problem bank" />
      <PageHeader
        title={problem.title}
        description={`Problem bank record for ${problem.lab?.name ?? "the public bank"} (${problem.lab?.code ?? "public"}).`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono">
              {problem.slug}
            </Badge>
            <StatusBadge status={problem.difficulty} />
            <StatusBadge status={problem.status} />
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
                {problem.lockReasons.join(" · ")}. Teachers cannot edit this
                problem or its test cases. As a super admin, changes to locked
                content require a recorded override reason and are written to the
                audit log.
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
                  Statement, format, constraints, ownership, and limits.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <DetailList
                  items={[
                    { label: "Slug", value: problem.slug },
                    {
                      label: "Lab",
                      value: problem.lab ? (
                        <Link
                          href={`/admin/labs/${problem.lab.id}`}
                          className="text-primary hover:underline"
                        >
                          {problem.lab.name} ({problem.lab.code})
                        </Link>
                      ) : (
                        "Public"
                      ),
                    },
                    { label: "Visibility", value: problem.visibility },
                    { label: "Difficulty", value: formatDifficulty(problem.difficulty) },
                    { label: "Time limit", value: `${problem.timeLimitMs} ms` },
                    { label: "Memory limit", value: `${problem.memoryLimitKb} KB` },
                    {
                      label: "Created by",
                      value: `${problem.createdBy.name} (${problem.createdBy.email})`,
                    },
                    { label: "Created", value: formatDateTime(problem.createdAt) },
                    { label: "Updated", value: formatDateTime(problem.updatedAt) },
                    {
                      label: "Supported languages",
                      value:
                        problem.templates.length === 0
                          ? "No starter templates"
                          : problem.templates
                              .map((template) => formatLanguage(template.language))
                              .join(", "),
                    },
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

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Pencil className="size-4 text-primary" />
                  Edit problem
                </CardTitle>
                <CardDescription>
                  {isLocked
                    ? "Provide an override reason to save changes to this locked problem."
                    : "Draft problems can be edited freely. Replace the starter templates for all supported languages here."}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ProblemForm
                  mode="admin"
                  apiBase="/api/v1/admin"
                  detailBasePath="/admin/problems"
                  overrideRequired={isLocked}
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

            <TestCaseManager
              mode="admin"
              apiBase="/api/v1/admin"
              problemId={problem.id}
              locked={isLocked}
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
              mode="admin"
              apiBase="/api/v1/admin"
              problemId={problem.id}
              listPath="/admin/problems"
              status={problem.status}
              isLocked={isLocked}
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
                          href={`/admin/assignments/${assignment.assignmentId}`}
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
