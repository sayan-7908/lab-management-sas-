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
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { ResetPasswordPanel } from "@/components/admin/reset-password-panel";
import { EmptyState } from "@/components/shared/empty-state";
import { StatCard } from "@/components/shared/stat-card";
import { HeroChip, WelcomeHero } from "@/components/shared/welcome-hero";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  formatAuditAction,
  formatDateTime,
  getFirstName,
  getInitials,
} from "@/lib/format";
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
      <WelcomeHero
        icon={ShieldCheck}
        eyebrow="Administration workspace"
        title={`Welcome back, ${getFirstName(user.name)}`}
        description="Live counts from the college database, active lab coverage, and recent account activity."
        chips={
          <>
            <Badge variant="hero" className="gap-1.5 py-1">
              <CalendarRange aria-hidden="true" />
              {data.activeSession
                ? `Active session: ${data.activeSession.name}`
                : "No active academic session"}
            </Badge>
            <HeroChip icon={FlaskConical}>{coverageLabel}</HeroChip>
          </>
        }
        actions={
          <>
            <Button asChild size="sm" variant="hero" className="h-9 px-3.5">
              <Link href="/admin/labs">
                <FlaskConical aria-hidden="true" />
                Manage labs
              </Link>
            </Button>
            <Button
              asChild
              size="sm"
              variant="hero-outline"
              className="h-9 px-3.5"
            >
              <Link href="/admin/academic-setup">
                <BookOpen aria-hidden="true" />
                Academic setup
              </Link>
            </Button>
          </>
        }
      />

      <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Students"
          value={counts.students}
          hint={`${counts.activeStudents} active of ${counts.students} total accounts`}
          icon={Users}
          tone="info"
        />
        <StatCard
          label="Teachers"
          value={counts.teachers}
          hint={`${counts.activeTeachers} active of ${counts.teachers} total accounts`}
          icon={GraduationCap}
          tone="violet"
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
          tone="primary"
        />
        <StatCard
          label="Labs"
          value={counts.labs}
          hint={`${counts.activeLabs} active of ${counts.labs} total labs`}
          icon={FlaskConical}
          tone="success"
        />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Active enrollments"
          value={counts.activeEnrollments}
          hint="Students actively enrolled in labs"
          icon={UserCheck}
          tone="success"
        />
        <StatCard
          label="Batches & courses"
          value={`${counts.batches} / ${counts.courses}`}
          hint={`${counts.batches} batches · ${counts.courses} courses configured`}
          icon={BookOpen}
          tone="info"
        />
        <StatCard
          label="Announcements"
          value={counts.activeAnnouncements}
          hint="Currently published and unexpired"
          icon={Megaphone}
          tone="warning"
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
          tone="primary"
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
                    className="group flex flex-col gap-3 rounded-xl border border-border/70 bg-background/50 p-4 transition-all hover:border-primary/25 hover:bg-card hover:shadow-card sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-indigo-500 to-violet-600 text-white shadow-sm shadow-indigo-500/25">
                        <FlaskConical className="size-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/admin/labs/${lab.id}`}
                            className="text-sm font-semibold text-foreground transition-colors group-hover:text-primary hover:underline"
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
                    </div>
                    <div className="flex min-w-0 items-center gap-2.5 sm:justify-end">
                      {lab.assignedTeacher ? (
                        <>
                          <Avatar className="hidden size-8 sm:flex">
                            <AvatarFallback className="text-[11px]">
                              {getInitials(lab.assignedTeacher.name)}
                            </AvatarFallback>
                          </Avatar>
                          <div className="min-w-0 sm:text-right">
                            <p className="truncate text-sm font-medium text-foreground">
                              {lab.assignedTeacher.name}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {lab.assignedTeacher.teacherId} ·{" "}
                              {lab.assignedTeacher.email}
                            </p>
                          </div>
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
              <ol className="relative space-y-5 before:absolute before:top-2 before:bottom-2 before:left-[4px] before:w-px before:bg-border">
                {data.recentActivity.map((entry) => (
                  <li key={entry.id} className="relative flex gap-3.5">
                    <span
                      aria-hidden="true"
                      className="relative z-10 mt-1.5 size-2.5 shrink-0 rounded-full bg-primary ring-4 ring-primary/10"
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
              </ol>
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
