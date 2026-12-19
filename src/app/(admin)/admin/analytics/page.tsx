import type { Metadata } from "next";
import Link from "next/link";
import {
  Building2,
  CalendarRange,
  FlaskConical,
  GraduationCap,
  Megaphone,
  ScrollText,
  UserCheck,
  Users,
} from "lucide-react";
import { ExportCsvButton } from "@/components/admin/export-csv-button";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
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
import { requireRole } from "@/server/auth/session";
import { getAdminAnalytics } from "@/server/services/admin/analytics";

export const metadata: Metadata = {
  title: "Analytics",
};

export default async function AdminAnalyticsPage() {
  await requireRole("SUPER_ADMIN");
  const data = await getAdminAnalytics();
  const { accounts, academics, labs, announcements, departmentSummaries, labSummaries, submissions } = data;

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Live, database-backed counts across accounts, academic setup, labs, enrollments, and announcements. No cached or invented metrics."
        actions={
          <div className="flex flex-wrap gap-2">
            <ExportCsvButton
              href="/api/v1/admin/students/export"
              label="Students CSV"
            />
            <ExportCsvButton
              href="/api/v1/admin/teachers/export"
              label="Teachers CSV"
            />
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Students"
          value={accounts.students.total}
          hint={`${accounts.students.active} active · ${accounts.students.inactive} inactive · ${accounts.students.suspended} suspended`}
          icon={Users}
        />
        <StatCard
          label="Teachers"
          value={accounts.teachers.total}
          hint={`${accounts.teachers.active} active · ${accounts.teachers.inactive} inactive · ${accounts.teachers.suspended} suspended`}
          icon={GraduationCap}
        />
        <StatCard
          label="Active enrollments"
          value={labs.activeEnrollments}
          hint={`${labs.enrollmentsByStatus.DROPPED} dropped · ${labs.enrollmentsByStatus.COMPLETED} completed`}
          icon={UserCheck}
        />
        <StatCard
          label="Active labs"
          value={labs.active}
          hint={`${labs.assignedActive} staffed · ${labs.draft} draft · ${labs.archived} archived`}
          icon={FlaskConical}
        />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Departments"
          value={academics.departments}
          hint={`${academics.activeDepartments} active`}
          icon={Building2}
        />
        <StatCard
          label="Academic sessions"
          value={academics.sessions}
          hint={
            academics.activeSession
              ? `Active: ${academics.activeSession.name}`
              : "No active session selected"
          }
          icon={CalendarRange}
        />
        <StatCard
          label="Batches & courses"
          value={`${academics.batches} / ${academics.courses}`}
          hint={`${academics.semesters} semesters · ${academics.activeCourses} active courses`}
          icon={ScrollText}
        />
        <StatCard
          label="Announcements"
          value={announcements.active}
          hint={`${announcements.active} active of ${announcements.total} total`}
          icon={Megaphone}
        />
      </div>

      <Alert variant="info" className="mt-6">
        <AlertDescription>{submissions.note}</AlertDescription>
      </Alert>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="size-4 text-primary" />
              Department summary
            </CardTitle>
            <CardDescription>
              Student, teacher, batch, and course counts per department.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {departmentSummaries.length === 0 ? (
              <EmptyState
                icon={Building2}
                title="No departments yet"
                description="Create departments in Academic Setup to see summaries."
              />
            ) : (
              <TableShell>
                <TableHead
                  columns={[
                    "Department",
                    "Status",
                    "Students",
                    "Teachers",
                    "Batches",
                    "Courses",
                  ]}
                />
                <tbody className="divide-y">
                  {departmentSummaries.map((department) => (
                    <tr key={department.id}>
                      <td className="px-4 py-3">
                        <Badge variant="outline" className="font-mono">
                          {department.code}
                        </Badge>
                        <p className="mt-1 text-sm font-medium text-foreground">
                          {department.name}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          status={department.isActive ? "ACTIVE" : "INACTIVE"}
                        />
                      </td>
                      <td className="px-4 py-3 text-sm text-foreground tabular-nums">
                        {department.students}
                      </td>
                      <td className="px-4 py-3 text-sm text-foreground tabular-nums">
                        {department.teachers}
                      </td>
                      <td className="px-4 py-3 text-sm text-foreground tabular-nums">
                        {department.batches}
                      </td>
                      <td className="px-4 py-3 text-sm text-foreground tabular-nums">
                        {department.courses}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="size-4 text-primary" />
              Lab utilization
            </CardTitle>
            <CardDescription>
              Active enrollment against lab capacity, with batches and schedule
              slot counts.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {labSummaries.length === 0 ? (
              <EmptyState
                icon={FlaskConical}
                title="No labs yet"
                description="Create labs to track utilization."
              />
            ) : (
              <TableShell>
                <TableHead
                  columns={[
                    "Lab",
                    "Status",
                    "Teacher",
                    "Enrollments",
                    "Utilization",
                    "Batches / Slots",
                  ]}
                />
                <tbody className="divide-y">
                  {labSummaries.map((lab) => (
                    <tr key={lab.id} className="align-top">
                      <td className="px-4 py-3">
                        <Link
                          href={`/admin/labs/${lab.id}`}
                          className="text-sm font-medium text-foreground hover:underline"
                        >
                          {lab.name}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="font-mono">
                            {lab.code}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            Room {lab.roomNumber}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={lab.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {lab.teacher ? (
                          <>
                            {lab.teacher.name}
                            <p className="mt-0.5 font-mono text-[11px]">
                              {lab.teacher.teacherId}
                            </p>
                          </>
                        ) : (
                          "Unassigned"
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm text-foreground tabular-nums">
                        {lab.activeEnrollments} / {lab.capacity}
                        <p className="text-xs font-normal text-muted-foreground">
                          {lab.totalEnrollments} total records
                        </p>
                      </td>
                      <td className="px-4 py-3 text-sm text-foreground tabular-nums">
                        {lab.utilizationPercent}%
                        <div className="mt-1.5 h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{
                              width: `${Math.min(lab.utilizationPercent, 100)}%`,
                            }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {lab.batches} batch{lab.batches === 1 ? "" : "es"} ·{" "}
                        {lab.schedules} slot{lab.schedules === 1 ? "" : "s"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
