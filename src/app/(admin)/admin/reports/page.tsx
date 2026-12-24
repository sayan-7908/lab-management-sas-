import type { Metadata } from "next";
import Link from "next/link";
import {
  Building2,
  ChartColumn,
  Download,
  FileText,
  FlaskConical,
  ShieldCheck,
  Trophy,
} from "lucide-react";
import {
  FilterBar,
  FilterField,
} from "@/components/admin/list-controls";
import { ExportFileButton } from "@/components/grading/export-file-button";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { LEADERBOARD_PERIOD_LABELS } from "@/lib/leaderboard";
import { parseQueryParams } from "@/lib/query";
import { adminLeaderboardQuerySchema } from "@/lib/validations/engagement";
import { requireRole } from "@/server/auth/session";
import { getAdminLeaderboardOptions } from "@/server/services/leaderboards";

export const metadata: Metadata = {
  title: "Reports",
};

export default async function AdminReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(adminLeaderboardQuerySchema, await searchParams);
  const options = await getAdminLeaderboardOptions();

  const leaderboardParams = new URLSearchParams({
    type: "leaderboard",
    scope: query.scope,
    period: query.period,
  });
  if (query.scope !== "COLLEGE" && query.scopeId) {
    leaderboardParams.set("scopeId", query.scopeId);
  }
  const leaderboardBase = `/api/v1/admin/reports?${leaderboardParams.toString()}`;

  return (
    <>
      <PageHeader
        title="Reports"
        description="Export live, database-backed CSV and PDF reports. Coordinates with analytics and leaderboards and every download is recorded in the audit log."
        actions={
          <Button asChild variant="outline" size="sm" className="h-9">
            <Link href="/admin/analytics">
              <ChartColumn className="size-3.5" />
              Analytics
            </Link>
          </Button>
        }
      />

      <div className="grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ChartColumn className="size-4 text-primary" />
              Analytics summary
            </CardTitle>
            <CardDescription>
              Account, academic setup, lab utilization, submission, department,
              lab, and ranking highlights in one export.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <ExportFileButton
              href="/api/v1/admin/reports?type=analytics-summary&format=csv"
              label="Summary CSV"
            />
            <ExportFileButton
              href="/api/v1/admin/reports?type=analytics-summary&format=pdf"
              label="Summary PDF"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="size-4 text-primary" />
              Department performance
            </CardTitle>
            <CardDescription>
              Student, enrollment, submission, completion, and graded-average
              metrics for every department.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <ExportFileButton
              href="/api/v1/admin/reports?type=department-performance&format=csv"
              label="Departments CSV"
            />
            <ExportFileButton
              href="/api/v1/admin/reports?type=department-performance&format=pdf"
              label="Departments PDF"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="size-4 text-primary" />
              Lab performance
            </CardTitle>
            <CardDescription>
              Lab staffing, assignments, submission acceptance, completion, and
              grading coverage.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <ExportFileButton
              href="/api/v1/admin/reports?type=lab-performance&format=csv"
              label="Labs CSV"
            />
            <ExportFileButton
              href="/api/v1/admin/reports?type=lab-performance&format=pdf"
              label="Labs PDF"
            />
          </CardContent>
        </Card>
      </div>

      <div className="mt-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Trophy className="size-4 text-primary" />
              Leaderboard report
            </CardTitle>
            <CardDescription>
              Download college, department, or lab rankings for any period.
              Reports never include hidden test cases or submission source.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <FilterBar basePath="/admin/reports">
              <FilterField label="Scope">
                <Select name="scope" defaultValue={query.scope}>
                  <option value="COLLEGE">College-wide</option>
                  <option value="DEPARTMENT">Department</option>
                  <option value="LAB">Lab</option>
                </Select>
              </FilterField>
              <FilterField
                label="Department or lab"
                className="min-w-64 flex-[2]"
              >
                <Select name="scopeId" defaultValue={query.scopeId ?? ""}>
                  <option value="">Select a department or lab</option>
                  <optgroup label="Departments">
                    {options.departments.map((department) => (
                      <option key={department.id} value={department.id}>
                        {department.code} — {department.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Labs">
                    {options.labs.map((lab) => (
                      <option key={lab.id} value={lab.id}>
                        {lab.code} — {lab.name} ({lab.status.toLowerCase()})
                      </option>
                    ))}
                  </optgroup>
                </Select>
              </FilterField>
              <FilterField label="Period">
                <Select name="period" defaultValue={query.period}>
                  <option value="ALL_TIME">All time</option>
                  <option value="WEEKLY">Weekly</option>
                  <option value="MONTHLY">Monthly</option>
                </Select>
              </FilterField>
            </FilterBar>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/20 p-4">
              <div className="space-y-1 text-sm">
                <p className="font-medium text-foreground">
                  {LEADERBOARD_PERIOD_LABELS[query.period]} leaderboard ·{" "}
                  {query.scope.toLowerCase()} scope
                </p>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <FileText className="size-3.5" />
                  CSV includes UTF-8 BOM and formula-injection protection;
                  PDF includes the same authorized data.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <ExportFileButton
                  href={`${leaderboardBase}&format=csv`}
                  label="Leaderboard CSV"
                />
                <ExportFileButton
                  href={`${leaderboardBase}&format=pdf`}
                  label="Leaderboard PDF"
                />
                <Button asChild variant="outline" size="sm" className="h-9">
                  <Link
                    href={`/admin/leaderboards?scope=${query.scope}&period=${query.period}${
                      query.scope !== "COLLEGE" && query.scopeId
                        ? `&scopeId=${query.scopeId}`
                        : ""
                    }`}
                  >
                    <Download className="size-3.5" />
                    Preview
                  </Link>
                </Button>
              </div>
            </div>

            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
              Report downloads are authorized server-side, return out-of-scope
              or unknown resources as 404, and create ADMIN_REPORT_EXPORTED
              audit entries with the actor and filters.
            </p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
