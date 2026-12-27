import type { Metadata } from "next";
import {
  ArchivedLabNotice,
  NoActiveLabNotice,
} from "@/components/teaching/teacher-no-lab";
import { BackLink } from "@/components/admin/back-link";
import { ProblemForm } from "@/components/teaching/problem-form";
import { PageHeader } from "@/components/shared/page-header";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { requireRole } from "@/server/auth/session";
import { resolveTeacherLabScope } from "@/server/services/teaching/shared";

export const metadata: Metadata = {
  title: "New problem",
};

export default async function TeacherNewProblemPage() {
  const user = await requireRole("TEACHER");
  const scope = await resolveTeacherLabScope(user.id);

  if (!scope) {
    return (
      <>
        <BackLink href="/teacher/problems" label="Back to question bank" />
        <PageHeader
          title="New problem"
          description="Add a reusable coding problem to your selected lab question bank."
        />
        <NoActiveLabNotice />
      </>
    );
  }

  if (scope.lab.status !== "ACTIVE") {
    return (
      <>
        <BackLink href="/teacher/problems" label="Back to question bank" />
        <PageHeader
          title="New problem"
          description={`Create a problem in ${scope.lab.name} (${scope.lab.code}).`}
        />
        <ArchivedLabNotice labName={scope.lab.name} />
      </>
    );
  }

  return (
    <>
      <BackLink href="/teacher/problems" label="Back to question bank" />
      <PageHeader
        title="New problem"
        description={`Create a coding problem in ${scope.lab.name} (${scope.lab.code}). It starts as a private draft in your selected lab question bank.`}
      />
      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle>Problem details</CardTitle>
          <CardDescription>
            Write the statement, constraints, execution limits, and starter
            code. Add visible examples and hidden test cases on the problem page
            before publishing.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProblemForm
            mode="teacher"
            apiBase="/api/v1/teacher"
            detailBasePath="/teacher/problems"
          />
        </CardContent>
      </Card>
    </>
  );
}
