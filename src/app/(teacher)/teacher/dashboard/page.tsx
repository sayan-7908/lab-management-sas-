import type { Metadata } from "next";
import Link from "next/link";
import {
  Award,
  BookOpen,
  CalendarClock,
  ClipboardList,
  FlaskConical,
  GraduationCap,
  LibraryBig,
  SquareTerminal,
  UserRound,
  Users,
} from "lucide-react";
import { TableHead, TableShell } from "@/components/admin/list-controls";
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { HeroChip, WelcomeHero } from "@/components/shared/welcome-hero";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDateTime, formatDifficulty, getFirstName } from "@/lib/format";
import { cn } from "@/lib/utils";
import { requireRole } from "@/server/auth/session";
import { getTeacherWorkspaceOverview } from "@/server/services/teaching/workspace";

export const metadata: Metadata = {
  title: "Teacher dashboard",
};

export default async function TeacherDashboardPage() {
  const user = await requireRole("TEACHER");
  const data = await getTeacherWorkspaceOverview(user.id);

  const labStatusLabel = data.assignment
    ? data.assignment.lab.status.charAt(0) +
      data.assignment.lab.status.slice(1).toLowerCase()
    : null;

  return (
    <>
      <WelcomeHero
        icon={FlaskConical}
        eyebrow="Teaching workspace"
        title={`Welcome back, ${getFirstName(user.name)}`}
        description="Live overview of your selected lab, assignments, question bank, and upcoming deadlines."
        chips={
          data.assignment ? (
            <>
              <HeroChip icon={FlaskConical}>
                {data.assignment.lab.name}
              </HeroChip>
              <Badge variant="hero" className="font-mono">
                {data.assignment.lab.code}
              </Badge>
              <Badge variant="hero" className="gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    data.assignment.lab.status === "ACTIVE"
                      ? "bg-emerald-300"
                      : "bg-amber-300",
                  )}
                />
                {labStatusLabel}
              </Badge>
              <HeroChip icon={Users}>
                {data.counts.activeStudents} active students
              </HeroChip>
            </>
          ) : undefined
        }
        actions={
          data.assignment ? (
            <>
              <Button asChild size="sm" variant="hero" className="h-9 px-3.5">
                <Link href="/teacher/lab">Open My Lab</Link>
              </Button>
              <Button
                asChild
                size="sm"
                variant="hero-outline"
                className="h-9 px-3.5"
              >
                <Link href="/teacher/assignments">Assignments</Link>
              </Button>
              <Button
                asChild
                size="sm"
                variant="hero-outline"
                className="h-9 px-3.5"
              >
                <Link href="/teacher/grades">Gradebook</Link>
              </Button>
            </>
          ) : undefined
        }
      />

      {!data.assignment || !data.labId ? (
        <div className="mt-6 space-y-6">
          <NoActiveLabNotice />
          <FacultyProfileCard profile={data.profile} />
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {data.assignment.lab.status !== "ACTIVE" && (
            <Alert variant="warning">
              <AlertDescription>
                {data.assignment.lab.name} is currently{" "}
                {data.assignment.lab.status.toLowerCase()}. Assignment and
                question-bank changes require an active lab.
              </AlertDescription>
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Active students"
              value={data.counts.activeStudents}
              hint={`${data.counts.totalEnrollments} total enrollment records in this lab`}
              icon={Users}
              tone="info"
            />
            <StatCard
              label="Published assignments"
              value={data.counts.publishedAssignments}
              hint={`${data.counts.draftAssignments} draft · ${data.counts.archivedAssignments} archived`}
              icon={ClipboardList}
              tone="primary"
            />
            <StatCard
              label="Open assignments"
              value={data.counts.activeAssignments}
              hint="Published assignments with a future deadline"
              icon={CalendarClock}
              tone="success"
            />
            <StatCard
              label="Question bank"
              value={data.counts.problemBank}
              hint={`${data.counts.publishedProblems} published · ${data.counts.draftProblems} draft`}
              icon={LibraryBig}
              tone="warning"
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <CardTitle className="flex items-center gap-2">
                    <FlaskConical className="size-4 text-primary" />
                    Your selected lab
                  </CardTitle>
                  <CardDescription>
                    Use the lab switcher to move between your assigned labs. Each
                    lab has one active responsible teacher.
                  </CardDescription>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href="/teacher/lab">Open My Lab</Link>
                </Button>
              </CardHeader>
              <CardContent className="space-y-5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold tracking-tight text-foreground">
                      {data.assignment.lab.name}
                    </h2>
                    <Badge variant="outline" className="font-mono">
                      {data.assignment.lab.code}
                    </Badge>
                  </div>
                  {data.assignment.lab.description && (
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {data.assignment.lab.description}
                    </p>
                  )}
                </div>

                <DetailList
                  items={[
                    { label: "Room", value: data.assignment.lab.roomNumber },
                    {
                      label: "Capacity",
                      value: `${data.assignment.lab.capacity} students`,
                    },
                    {
                      label: "Lab batches",
                      value: `${data.counts.labBatches} linked batch${
                        data.counts.labBatches === 1 ? "" : "es"
                      }`,
                    },
                    {
                      label: "Weekly schedule",
                      value: `${data.counts.scheduleSlots} active slot${
                        data.counts.scheduleSlots === 1 ? "" : "s"
                      }`,
                    },
                    {
                      label: "Responsible teacher since",
                      value: formatDateTime(data.assignment.assignedAt),
                    },
                  ]}
                />
              </CardContent>
            </Card>

            <FacultyProfileCard profile={data.profile} />
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <CardTitle className="flex items-center gap-2">
                    <CalendarClock className="size-4 text-primary" />
                    Upcoming deadlines
                  </CardTitle>
                  <CardDescription>
                    Published assignments for your selected lab with a future deadline.
                  </CardDescription>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href="/teacher/assignments">All assignments</Link>
                </Button>
              </CardHeader>
              <CardContent>
                {data.upcomingDeadlines.length === 0 ? (
                  <EmptyState
                    icon={CalendarClock}
                    title="No upcoming deadlines"
                    description="Publish a draft assignment with a future deadline and it will appear here."
                    className="py-6"
                  />
                ) : (
                  <TableShell>
                    <TableHead
                      columns={["Assignment", "Deadline", "Questions", "Batches"]}
                    />
                    <tbody className="divide-y">
                      {data.upcomingDeadlines.map((assignment) => (
                        <tr key={assignment.id} className="align-top">
                          <td className="px-4 py-3">
                            <Link
                              href={`/teacher/assignments/${assignment.id}`}
                              className="text-sm font-medium text-foreground hover:underline"
                            >
                              {assignment.title}
                            </Link>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {formatDateTime(assignment.startAt)}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs font-medium text-foreground">
                            {formatDateTime(assignment.dueAt)}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">
                            {assignment.questionCount} question
                            {assignment.questionCount === 1 ? "" : "s"} ·{" "}
                            {assignment.totalPoints} pts
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">
                            {assignment.batchCount === 0
                              ? "Whole lab"
                              : `${assignment.batchCount} batch${
                                  assignment.batchCount === 1 ? "" : "es"
                                }`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </TableShell>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <CardTitle className="flex items-center gap-2">
                    <ClipboardList className="size-4 text-primary" />
                    Recent assignments
                  </CardTitle>
                  <CardDescription>
                    The most recently updated assignments in your selected lab.
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent>
                {data.recentAssignments.length === 0 ? (
                  <EmptyState
                    icon={ClipboardList}
                    title="No assignments yet"
                    description="Create a draft assignment, attach problems from your question bank, and publish it when ready."
                    action={
                      <Button asChild size="sm">
                        <Link href="/teacher/assignments/new">Create assignment</Link>
                      </Button>
                    }
                    className="py-6"
                  />
                ) : (
                  <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70 bg-background/50">
                    {data.recentAssignments.map((assignment) => (
                      <div
                        key={assignment.id}
                        className="group flex flex-col gap-2 p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <Link
                            href={`/teacher/assignments/${assignment.id}`}
                            className="text-sm font-semibold text-foreground transition-colors group-hover:text-primary hover:underline"
                          >
                            {assignment.title}
                          </Link>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {assignment.questionCount} question
                            {assignment.questionCount === 1 ? "" : "s"} ·{" "}
                            {assignment.totalPoints} pts · due{" "}
                            {formatDateTime(assignment.dueAt)}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">
                            Updated {formatDateTime(assignment.updatedAt)}
                          </p>
                        </div>
                        <StatusBadge status={assignment.status} />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <CardTitle className="flex items-center gap-2">
                    <LibraryBig className="size-4 text-primary" />
                    Recent question bank activity
                  </CardTitle>
                  <CardDescription>
                    Recently updated coding problems in your selected lab.
                  </CardDescription>
                </div>
                <Button asChild size="sm" variant="outline">
                  <Link href="/teacher/problems">Question bank</Link>
                </Button>
              </CardHeader>
              <CardContent>
                {data.recentProblems.length === 0 ? (
                  <EmptyState
                    icon={LibraryBig}
                    title="No problems yet"
                    description="Create your first coding problem with starter code and sample tests."
                    action={
                      <Button asChild size="sm">
                        <Link href="/teacher/problems/new">New problem</Link>
                      </Button>
                    }
                    className="py-6"
                  />
                ) : (
                  <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70 bg-background/50">
                    {data.recentProblems.map((problem) => (
                      <div
                        key={problem.id}
                        className="group flex items-center justify-between gap-3 p-4 transition-colors hover:bg-muted/40"
                      >
                        <div className="min-w-0">
                          <Link
                            href={`/teacher/problems/${problem.id}`}
                            className="text-sm font-semibold text-foreground transition-colors group-hover:text-primary hover:underline"
                          >
                            {problem.title}
                          </Link>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {formatDifficulty(problem.difficulty)} · Updated{" "}
                            {formatDateTime(problem.updatedAt)}
                          </p>
                        </div>
                        <StatusBadge status={problem.status} />
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <SquareTerminal className="size-4 text-primary" />
                  Submissions and evaluation
                </CardTitle>
                <CardDescription>
                  Live submission review, evaluation backlog, completion, and
                  performance for your selected lab.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Alert variant="info">
                  <BookOpen />
                  <AlertDescription>{data.submissions.note}</AlertDescription>
                </Alert>
                <div className="grid gap-3 sm:grid-cols-3">
                  <LiveMetric
                    label="Pending evaluation"
                    value={
                      data.submissions.available
                        ? String(data.submissions.pendingEvaluation)
                        : "—"
                    }
                  />
                  <LiveMetric
                    label="Completion rate"
                    value={
                      data.submissions.available
                        ? `${data.submissions.completionRate}%`
                        : "—"
                    }
                  />
                  <LiveMetric
                    label="Average performance"
                    value={
                      data.submissions.available &&
                      data.submissions.averagePerformance !== null
                        ? `${data.submissions.averagePerformance}%`
                        : "—"
                    }
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="outline">
                    <Link href="/teacher/submissions">
                      <SquareTerminal className="size-4" />
                      Review submissions
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href="/teacher/grades">
                      <Award className="size-4" />
                      Gradebook
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link href="/teacher/analytics">Analytics</Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

function FacultyProfileCard({
  profile,
}: {
  profile: Awaited<
    ReturnType<typeof getTeacherWorkspaceOverview>
  >["profile"];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <GraduationCap className="size-4 text-primary" />
          Faculty profile
        </CardTitle>
        <CardDescription>Your academic staff record.</CardDescription>
      </CardHeader>
      <CardContent>
        {profile ? (
          <>
            <DetailList
              items={[
                { label: "Teacher ID", value: profile.teacherId },
                {
                  label: "Designation",
                  value: profile.designation || "Not provided",
                },
                {
                  label: "Department",
                  value: `${profile.department.name} (${profile.department.code})`,
                },
              ]}
            />
            <Button asChild variant="outline" size="sm" className="mt-5">
              <Link href="/teacher/profile">
                <UserRound className="size-4" />
                View profile
              </Link>
            </Button>
          </>
        ) : (
          <EmptyState
            icon={GraduationCap}
            title="Faculty profile not set up"
            description="Your account is active, but no teacher record is linked to it yet. Contact your college administrator."
          />
        )}
      </CardContent>
    </Card>
  );
}

function LiveMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/70 bg-muted/30 px-3.5 py-3">
      <p className="text-[11px] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
        {label}
      </p>
      <p className="mt-1 text-lg font-semibold tracking-tight text-foreground tabular-nums">
        {value}
      </p>
    </div>
  );
}
