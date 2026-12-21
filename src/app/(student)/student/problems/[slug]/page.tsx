import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/admin/back-link";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { StudentProfileMissingNotice } from "@/components/student/student-notices";
import {
  StudentWorkspace,
  type StudentWorkspaceAssignment,
  type StudentWorkspaceAssignmentOption,
  type StudentWorkspaceProblem,
} from "@/components/student/workspace";
import type { SupportedLanguage } from "@/lib/languages";
import { parseQueryParams } from "@/lib/query";
import { studentProblemDetailQuerySchema } from "@/lib/validations/submissions";
import { AppError, NotFoundError } from "@/server/api/errors";
import { requireRole } from "@/server/auth/session";
import { getStudentProblemWorkspace } from "@/server/services/student/workspace";

export const metadata: Metadata = {
  title: "Coding workspace",
};

export default async function StudentProblemWorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("STUDENT");
  const { slug } = await params;
  const query = parseQueryParams(
    studentProblemDetailQuerySchema,
    await searchParams,
  );

  let data: Awaited<ReturnType<typeof getStudentProblemWorkspace>>;
  try {
    data = await getStudentProblemWorkspace(user.id, slug, {
      assignmentId: query.assignmentId ?? null,
    });
  } catch (error) {
    if (
      error instanceof AppError &&
      error.code === "STUDENT_PROFILE_MISSING"
    ) {
      return (
        <>
          <BackLink href="/student/problems" label="Back to problems" />
          <PageHeader
            title="Coding workspace"
            description="Solve problems in the browser-based code editor."
          />
          <StudentProfileMissingNotice />
        </>
      );
    }
    if (error instanceof NotFoundError) notFound();
    throw error;
  }

  const problem: StudentWorkspaceProblem = {
    id: data.problem.id,
    slug: data.problem.slug,
    title: data.problem.title,
    description: data.problem.description,
    inputFormat: data.problem.inputFormat,
    outputFormat: data.problem.outputFormat,
    constraints: data.problem.constraints,
    difficulty: data.problem.difficulty,
    visibility: data.problem.visibility,
    timeLimitMs: data.problem.timeLimitMs,
    memoryLimitKb: data.problem.memoryLimitKb,
    templates: data.problem.templates.map((template) => ({
      language: template.language as SupportedLanguage,
      starterCode: template.starterCode,
    })),
    testCases: data.problem.testCases.map((testCase) => ({
      id: testCase.id,
      order: testCase.order,
      input: testCase.input,
      expectedOutput: testCase.expectedOutput,
      explanation: testCase.explanation,
    })),
    hiddenTestCount: data.problem.hiddenTestCount,
  };

  const assignment: StudentWorkspaceAssignment | null = data.assignment
    ? {
        id: data.assignment.id,
        title: data.assignment.title,
        description: data.assignment.description,
        instructions: data.assignment.instructions,
        startAt: data.assignment.startAt.toISOString(),
        dueAt: data.assignment.dueAt.toISOString(),
        allowLateSubmission: data.assignment.allowLateSubmission,
        latePenaltyPercent: data.assignment.latePenaltyPercent,
        lab: data.assignment.lab,
        course: data.assignment.course,
        question: data.assignment.question,
      }
    : null;

  const assignmentOptions: StudentWorkspaceAssignmentOption[] =
    data.assignmentOptions.map((option) => ({
      id: option.id,
      title: option.title,
      startAt: option.startAt.toISOString(),
      dueAt: option.dueAt.toISOString(),
      allowLateSubmission: option.allowLateSubmission,
      isOpen: option.isOpen,
      isPastDue: option.isPastDue,
    }));

  const supportedLanguages = data.supportedLanguages as SupportedLanguage[];
  const initialLanguage =
    problem.templates.find((template) =>
      supportedLanguages.includes(template.language),
    )?.language ??
    supportedLanguages[0] ??
    "PYTHON";

  const initialCodes: Record<string, string> = {};
  for (const template of problem.templates) {
    initialCodes[template.language] = template.starterCode;
  }

  return (
    <>
      <BackLink href="/student/problems" label="Back to problems" />
      <PageHeader
        title={problem.title}
        description={
          assignment
            ? `${assignment.title} · ${assignment.lab.name} (${assignment.lab.code})`
            : problem.visibility === "PUBLIC"
              ? "Public practice problem"
              : "Problem workspace"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={problem.difficulty} />
            {data.progress ? (
              <StatusBadge status={data.progress.status} />
            ) : null}
          </div>
        }
      />
      <StudentWorkspace
        problem={problem}
        assignment={assignment}
        assignmentOptions={assignmentOptions}
        permissions={data.permissions}
        supportedLanguages={supportedLanguages}
        initialLanguage={initialLanguage}
        initialCodes={initialCodes}
      />
    </>
  );
}
