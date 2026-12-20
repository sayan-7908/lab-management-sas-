import type { Metadata } from "next";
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
import { getAdminAssignmentFilterOptions } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "New assignment",
};

export default async function AdminNewAssignmentPage() {
  await requireRole("SUPER_ADMIN");
  const options = await getAdminAssignmentFilterOptions();

  return (
    <>
      <BackLink href="/admin/assignments" label="Back to assignments" />
      <PageHeader
        title="Create assignment"
        description="Super admins choose the lab that owns the assignment. Assignments can only be created for active labs."
      />
      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle>Assignment details</CardTitle>
          <CardDescription>
            New assignments start as drafts. Add questions and publish when
            every attached problem is ready.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AssignmentForm
            mode="admin"
            apiBase="/api/v1/admin"
            detailBasePath="/admin/assignments"
            courses={options.courses}
            batches={[]}
            labs={options.labs}
          />
        </CardContent>
      </Card>
    </>
  );
}
