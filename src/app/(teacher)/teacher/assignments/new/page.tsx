import type { Metadata } from "next";
import {
  ArchivedLabNotice,
  NoActiveLabNotice,
} from "@/components/teaching/teacher-no-lab";
import { BackLink } from "@/components/admin/back-link";
import { AssignmentForm } from "@/components/teaching/assignment-form";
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
import { getTeacherAssignmentFormOptions } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "New assignment",
};

export default async function TeacherNewAssignmentPage() {
  const user = await requireRole("TEACHER");
  const scope = await resolveTeacherLabScope(user.id);

  if (!scope) {
    return (
      <>
        <BackLink href="/teacher/assignments" label="Back to assignments" />
        <PageHeader
          title="Create assignment"
          description="Create a coding assignment for your selected lab."
        />
        <NoActiveLabNotice />
      </>
    );
  }

  if (scope.lab.status !== "ACTIVE") {
    return (
      <>
        <BackLink href="/teacher/assignments" label="Back to assignments" />
        <PageHeader
          title="Create assignment"
          description={`Draft an assignment for ${scope.lab.name} (${scope.lab.code}).`}
        />
        <ArchivedLabNotice labName={scope.lab.name} />
      </>
    );
  }

  const options = await getTeacherAssignmentFormOptions(user.id);

  return (
    <>
      <BackLink href="/teacher/assignments" label="Back to assignments" />
      <PageHeader
        title="Create assignment"
        description={`Draft an assignment for ${options.lab.name} (${options.lab.code}). Students only see it after it is published.`}
      />
      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle>Assignment details</CardTitle>
          <CardDescription>
            New assignments start as drafts. After creating the assignment,
            attach problems from your question bank, review publish readiness,
            and publish it when ready.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AssignmentForm
            mode="teacher"
            apiBase="/api/v1/teacher"
            detailBasePath="/teacher/assignments"
            courses={options.courses}
            batches={options.batches}
          />
        </CardContent>
      </Card>
    </>
  );
}
