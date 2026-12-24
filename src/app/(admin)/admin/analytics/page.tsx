import type { Metadata } from "next";
import Link from "next/link";
import {
  Activity,
  Award,
  Building2,
  CalendarRange,
  ChartColumn,
  CircleCheck,
  Clock3,
  FlaskConical,
  GraduationCap,
  Megaphone,
  ScrollText,
  SquareTerminal,
  Trophy,
  UserCheck,
  Users,
} from "lucide-react";
import {
  PerformanceBarChart,
  SubmissionTrendChart,
} from "@/components/analytics/activity-charts";
import { LeaderboardTable } from "@/components/analytics/leaderboard-table";
import { ExportCsvButton } from "@/components/admin/export-csv-button";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { ExportFileButton } from "@/components/grading/export-file-button";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateOnly, formatDateTime } from "@/lib/format";
import { LEADERBOARD_PERIOD_LABELS } from "@/lib/leaderboard";
import { requireRole } from "@/server/auth/session";
import { getAdminAnalytics } from "@/server/services/admin/analytics";

export const metadata: Metadata = {
  title: "Analytics",
};

function ActivityWindowSummary({
  label,
  window,
}: {
  label: string;
  window: {
    periodKey: string;
    start: Date;
    end: Date;
    submissions: number;
    accepted: number;
    activeStudents: number;
    acceptanceRate: number;
  };
}) {
  return (
    <div className="rounded-xl border bg-muted/20 p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {label}
        </p>
        <Badge variant="outline" className="font-mono">
          {window.periodKey}
        </Badge>
      </div>
      <p className="mt-2 text-2xl font-semibold text-foreground tabular-nums">
        {window.submissions}
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          submissions
        </span>
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div>
          <dt className="text-muted-foreground">Accepted</dt>
          <dd className="font-medium text-foreground tabular-nums">
            {window.accepted}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Acceptance rate</dt>
          <dd className="font-medium text-foreground tabular-nums">
            {window.acceptanceRate}%
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Active students</dt>
          <dd className="font-medium text-foreground tabular-nums">
            {window.activeStudents}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Window</dt>
          <dd className="font-medium text-foreground">
            {formatDateOnly(window.start)} – {formatDateOnly(window.end)}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export default async function AdminAnalyticsPage() {
  await requireRole("SUPER_ADMIN");
  const data = await getAdminAnalytics();
  const {
    accounts,
    academics,
    labs,
    announcements,
    departmentSummaries,
    labSummaries,
    submissions,
    activity,
    submissionTrends,
    departmentPerformance,
    labPerformance,
    rankings,
  } = data;

  return (
    <>
      <PageHeader
        title="Analytics"
        description="Live, database-backed counts and performance analytics across accounts, academic setup, labs, submissions, departments, leaderboards, and announcements. No cached or invented metrics."
        actions={
          <div className="flex flex-wrap gap-2">
            <ExportCsvButton
              href="/api/v1/admin/reports?type=analytics-summary&format=csv"
              label="Summary CSV"
            />
            <ExportFileButton
              href="/api/v1/admin/reports?type=analytics-summary&format=pdf"
              label="Summary PDF"
            />
            <Button asChild variant="outline" size="sm" className="h-9">
              <Link href="/admin/leaderboards">
                <Trophy className="size-3.5" />
                Leaderboards
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm" className="h-9">
              <Link href="/admin/reports">
                <ScrollText className="size-3.5" />
                Reports
              </Link>
            </Button>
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

      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Graded submissions"
          value={submissions.total}
          hint={`${submissions.runOnly} run-only executions excluded`}
          icon={SquareTerminal}
        />
        <StatCard
          label="Accepted submissions"
          value={submissions.accepted}
          hint={`${submissions.acceptanceRate}% acceptance rate`}
          icon={CircleCheck}
        />
        <StatCard
          label="Pending submissions"
          value={submissions.pending}
          hint={
            submissions.lastSubmittedAt
              ? `Last at ${formatDateTime(submissions.lastSubmittedAt)}`
              : "No graded submissions yet"
          }
          icon={Clock3}
        />
        <StatCard
          label="Leaderboard snapshots"
          value={rankings.allTime.totalStudents}
          hint={`Computed ${formatDateTime(rankings.allTime.computedAt)} · ${rankings.allTime.timeZone}`}
          icon={Trophy}
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ChartColumn className="size-4 text-primary" />
              30-day submission trends
            </CardTitle>
            <CardDescription>
              Graded submissions and accepted results per day in the college
              timezone ({activity.timeZone}). Run-only executions are excluded.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SubmissionTrendChart data={submissionTrends} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="size-4 text-primary" />
              Weekly and monthly activity
            </CardTitle>
            <CardDescription>
              Period windows follow the configured college timezone (
              {activity.timeZone}).
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
            <ActivityWindowSummary label="This week" window={activity.weekly} />
            <ActivityWindowSummary label="This month" window={activity.monthly} />
          </CardContent>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="size-4 text-primary" />
              Department performance
            </CardTitle>
            <CardDescription>
              Live submissions, completion, and graded averages per department.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {departmentPerformance.length === 0 ? (
              <EmptyState
                icon={Building2}
                title="No departments yet"
                description="Create departments in Academic Setup to see performance."
              />
            ) : (
              <>
                <PerformanceBarChart
                  label="Department"
                  data={departmentPerformance.map((department) => ({
                    name: department.code,
                    submissions: department.submissions,
                    accepted: department.acceptedSubmissions,
                  }))}
                />
                <TableShell>
                  <TableHead
                    columns={[
                      "Department",
                      "Students",
                      "Submissions",
                      "Acceptance",
                      "Completion",
                      "Avg %",
                    ]}
                  />
                  <tbody className="divide-y">
                    {departmentPerformance.map((department) => (
                      <tr key={department.id} className="align-top">
                        <td className="px-4 py-3">
                          <Badge variant="outline" className="font-mono">
                            {department.code}
                          </Badge>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {department.name}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {department.students}
                          <p className="text-muted-foreground">
                            {department.activeEnrollments} enrollment
                            {department.activeEnrollments === 1 ? "" : "s"}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {department.submissions}
                          <p className="text-muted-foreground">
                            {department.acceptedSubmissions} accepted
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {department.acceptanceRate}%
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {department.completionRate}%
                          <p className="text-muted-foreground">
                            {department.completedPairs}/
                            {department.assignedPairs} pairs
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs tabular-nums">
                          {department.averagePercentage !== null
                            ? `${department.averagePercentage}%`
                            : "—"}
                          <p className="text-muted-foreground">
                            {department.gradedCount} graded
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="size-4 text-primary" />
              Lab performance
            </CardTitle>
            <CardDescription>
              Live assignments, submissions, completion, and averages per lab.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {labPerformance.length === 0 ? (
              <EmptyState
                icon={FlaskConical}
                title="No labs yet"
                description="Create labs to track performance."
              />
            ) : (
              <TableShell>
                <TableHead
                  columns={[
                    "Lab",
                    "Students",
                    "Assignments",
                    "Submissions",
                    "Completion",
                    "Avg %",
                  ]}
                />
                <tbody className="divide-y">
                  {labPerformance.map((lab) => (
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
                          <StatusBadge status={lab.status} />
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {lab.teacher
                            ? `${lab.teacher.name} (${lab.teacher.teacherId})`
                            : "Unassigned"}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {lab.activeStudents}
                        <p className="text-muted-foreground">
                          {lab.totalEnrollments} total
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {lab.assignmentCount}
                        <p className="text-muted-foreground">
                          {lab.publishedAssignments} published
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {lab.submissions}
                        <p className="text-muted-foreground">
                          {lab.acceptedSubmissions} accepted ·{" "}
                          {lab.acceptanceRate}%
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {lab.completionRate}%
                        <p className="text-muted-foreground">
                          {lab.completedPairs}/{lab.assignedPairs} pairs
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {lab.averagePercentage !== null
                          ? `${lab.averagePercentage}%`
                          : "—"}
                        <p className="text-muted-foreground">
                          {lab.gradedCount} graded
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        {(
          [
            ["allTime", "ALL_TIME", "All-time rankings"],
            ["weekly", "WEEKLY", "Weekly rankings"],
            ["monthly", "MONTHLY", "Monthly rankings"],
          ] as const
        ).map(([key, period, title]) => {
          const board = rankings[key];
          return (
            <Card key={key}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Award className="size-4 text-primary" />
                  {title}
                </CardTitle>
                <CardDescription>
                  {LEADERBOARD_PERIOD_LABELS[period]} · {board.scopeName} ·{" "}
                  {board.periodKey}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {board.entries.length === 0 ? (
                  <EmptyState
                    icon={Trophy}
                    title="No ranked students yet"
                    description="Snapshots populate once students solve problems or earn assignment grades."
                    className="py-6"
                  />
                ) : (
                  <LeaderboardTable
                    entries={board.entries.slice(0, 5)}
                    compact
                  />
                )}
                <Link
                  href={`/admin/leaderboards?scope=COLLEGE&period=${period}`}
                  className="inline-block text-sm font-medium text-primary hover:underline"
                >
                  Open full leaderboard
                </Link>
              </CardContent>
            </Card>
          );
        })}
      </div>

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
