import type { Metadata } from "next";
import Link from "next/link";
import {
  BookOpen,
  Building2,
  CalendarRange,
  FlaskConical,
  GraduationCap,
  KeyRound,
  Megaphone,
  ScrollText,
  UserCheck,
  Users,
} from "lucide-react";
import { ResetPasswordPanel } from "@/components/admin/reset-password-panel";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatAuditAction, formatDateTime, getFirstName } from "@/lib/format";
import { requireRole } from "@/server/auth/session";
import { getAdminDashboardData } from "@/server/services/dashboard";

export const metadata: Metadata = {
  title: "Admin dashboard",
};

export default async function AdminDashboardPage() {
  const user = await requireRole("SUPER_ADMIN");
  const data = await getAdminDashboardData();
  const { counts } = data;

  const labCoverage = {
    covered: counts.assignedActiveLabs,
    total: counts.activeLabs,
  };
  const coverageVariant =
    labCoverage.total === 0
      ? "muted"
      : labCoverage.covered === labCoverage.total
        ? "success"
        : "warning";
  const coverageLabel =
    labCoverage.total === 0
      ? "No active labs"
      : `${labCoverage.covered} of ${labCoverage.total} active labs staffed`;

  return (
    <>
      <PageHeader
        title={`Welcome back, ${getFirstName(user.name)}`}
        description="Live counts from the college database, active lab coverage, and recent account activity."
        actions={
          <Badge variant={data.activeSession ? "info" : "warning"}>
            <CalendarRange />
            {data.activeSession
              ? `Active session: ${data.activeSession.name}`
              : "No active academic session"}
          </Badge>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Students"
          value={counts.students}
          hint={`${counts.activeStudents} active of ${counts.students} total accounts`}
          icon={Users}
        />
        <StatCard
          label="Teachers"
          value={counts.teachers}
          hint={`${counts.activeTeachers} active of ${counts.teachers} total accounts`}
          icon={GraduationCap}
        />
        <StatCard
          label="Departments"
          value={counts.departments}
          hint={
            counts.departments === 0
              ? "No departments configured yet"
              : `${counts.activeDepartments} active of ${counts.departments} departments`
          }
          icon={Building2}
        />
        <StatCard
          label="Labs"
          value={counts.labs}
          hint={`${counts.activeLabs} active of ${counts.labs} total labs`}
          icon={FlaskConical}
        />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active enrollments"
          value={counts.activeEnrollments}
          hint="Students actively enrolled in labs"
          icon={UserCheck}
        />
        <StatCard
          label="Batches & courses"
          value={`${counts.batches} / ${counts.courses}`}
          hint={`${counts.batches} batches · ${counts.courses} courses configured`}
          icon={BookOpen}
        />
        <StatCard
          label="Announcements"
          value={counts.activeAnnouncements}
          hint="Currently published and unexpired"
          icon={Megaphone}
        />
        <StatCard
          label="Active session"
          value={data.activeSession?.name ?? "—"}
          hint={
            data.activeSession
              ? "Used for batches, lab enrollments, and schedules"
              : "Activate a session in Academic Setup"
          }
          icon={CalendarRange}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle className="flex items-center gap-2">
                <FlaskConical className="size-4 text-primary" />
                Active labs
              </CardTitle>
              <CardDescription>
                Each active lab has exactly one responsible teacher.
              </CardDescription>
            </div>
            <Badge variant={coverageVariant} className="mt-0.5 shrink-0">
              {coverageLabel}
            </Badge>
          </CardHeader>
          <CardContent>
            {data.activeLabs.length === 0 ? (
              <EmptyState
                icon={FlaskConical}
                title="No active labs yet"
                description="Create a lab, assign a responsible teacher, and activate it from Labs."
                action={
                  <Link
                    href="/admin/labs"
                    className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Manage labs
                  </Link>
                }
              />
            ) : (
              <ul className="space-y-3">
                {data.activeLabs.map((lab) => (
                  <li
                    key={lab.id}
                    className="flex flex-col gap-3 rounded-lg border bg-background p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/admin/labs/${lab.id}`}
                          className="text-sm font-medium text-foreground hover:underline"
                        >
                          {lab.name}
                        </Link>
                        <Badge variant="outline" className="font-mono">
                          {lab.code}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Room {lab.roomNumber} · Capacity {lab.capacity}
                      </p>
                    </div>
                    <div className="min-w-0 sm:text-right">
                      {lab.assignedTeacher ? (
                        <>
                          <p className="truncate text-sm font-medium text-foreground">
                            {lab.assignedTeacher.name}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">
                            {lab.assignedTeacher.teacherId} ·{" "}
                            {lab.assignedTeacher.email}
                          </p>
                        </>
                      ) : (
                        <Badge variant="warning">No teacher assigned</Badge>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {counts.activeLabs > data.activeLabs.length && (
              <p className="mt-4 text-xs text-muted-foreground">
                Showing {data.activeLabs.length} of {counts.activeLabs} active
                labs.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ScrollText className="size-4 text-primary" />
              Recent activity
            </CardTitle>
            <CardDescription>
              Latest audit events recorded by the platform.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.recentActivity.length === 0 ? (
              <EmptyState
                icon={ScrollText}
                title="No activity yet"
                description="Sign-ins, password changes, and administrative actions will appear here as they happen."
              />
            ) : (
              <ul className="space-y-4">
                {data.recentActivity.map((entry) => (
                  <li key={entry.id} className="flex gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">
                        {formatAuditAction(entry.action)}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {entry.actorName ?? "System"} · {entry.entityType}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {formatDateTime(entry.createdAt)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <Link
              href="/admin/audit-logs"
              className="mt-4 inline-block text-xs font-medium text-primary underline-offset-4 hover:underline"
            >
              View all audit logs
            </Link>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="size-4 text-primary" />
            Password resets
          </CardTitle>
          <CardDescription>
            Issue a temporary password to a student or teacher. Their existing
            sessions are signed out immediately and they must choose a new
            password at next sign-in. Super admin accounts cannot be reset here.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ResetPasswordPanel users={data.resettableUsers} />
          <p className="mt-4 text-xs text-muted-foreground">
            Showing up to 12 student and teacher accounts, ordered by name. Use
            the Students or Teachers screens to create, edit, and deactivate
            accounts.
          </p>
        </CardContent>
      </Card>
    </>
  );
}
