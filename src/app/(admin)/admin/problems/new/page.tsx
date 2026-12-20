import type { Metadata } from "next";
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
import { getAdminProblemFormOptions } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "New problem",
};

export default async function AdminNewProblemPage() {
  await requireRole("SUPER_ADMIN");
  const options = await getAdminProblemFormOptions();

  return (
    <>
      <BackLink href="/admin/problems" label="Back to problem bank" />
      <PageHeader
        title="Create problem"
        description="Create a public coding problem or a lab-scoped problem. Problems start as drafts and can be published once starter code and visible and hidden tests exist."
      />
      <Card className="max-w-3xl">
        <CardHeader>
          <CardTitle>Problem details</CardTitle>
          <CardDescription>
            Choose visibility and lab ownership, write the statement and limits,
            and provide starter code. Add test cases from the problem page.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProblemForm
            mode="admin"
            apiBase="/api/v1/admin"
            detailBasePath="/admin/problems"
            labs={options.labs}
          />
        </CardContent>
      </Card>
    </>
  );
}
