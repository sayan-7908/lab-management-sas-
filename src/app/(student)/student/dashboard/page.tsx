import type { Metadata } from "next";
import Link from "next/link";
import {
  Activity,
  Award,
  CalendarClock,
  CircleCheck,
  ClipboardList,
  Code2,
  Flame,
  FlaskConical,
  GraduationCap,
  ListChecks,
  SquareTerminal,
  Target,
  UserRound,
} from "lucide-react";
import { DetailList } from "@/components/shared/detail-list";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { StatusBadge } from "@/components/shared/status-badge";
import { HeroChip, WelcomeHero } from "@/components/shared/welcome-hero";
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
  formatDateOnly,
  formatDateTime,
  formatDifficulty,
  formatLanguage,
  getFirstName,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { requireRole } from "@/server/auth/session";
import { getStudentDashboardOverview } from "@/server/services/student/workspace";

export const metadata: Metadata = {
  title: "Student dashboard",
};

const DIFFICULTY_BARS: Record<string, string> = {
  EASY: "from-emerald-500 to-teal-500",
  MEDIUM: "from-amber-500 to-orange-500",
  HARD: "from-rose-500 to-red-500",
};

export default async function StudentDashboardPage() {
  const user = await requireRole("STUDENT");
  const data = await getStudentDashboardOverview(user.id);

  if (!data.profile) {
    return (
      <>
        <PageHeader
          title={`Welcome back, ${getFirstName(user.name)}`}
          description="Your student workspace, academic record, and upcoming lab activity."
        />
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GraduationCap className="size-4 text-primary" />
              Academic profile
            </CardTitle>
            <CardDescription>
              Your current enrolment details from the college record.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={GraduationCap}
              title="Student profile not set up"
              description="Your account is active, but no student record is linked to it yet. Contact your college administrator."
            />
          </CardContent>
        </Card>
      </>
    );
  }

  const profile = data.profile;

  return (
    <>
      <WelcomeHero
        icon={GraduationCap}
        eyebrow={`${profile.department.code} · ${profile.currentSemester.label}`}
        title={`Welcome back, ${getFirstName(user.name)}`}
        description="Live overview of your practice progress, assignments, labs, and submissions."
        chips={
          <>
            <HeroChip icon={Flame}>
              {data.stats.currentStreakDays}-day streak
            </HeroChip>
            <HeroChip icon={Target}>
              {data.stats.solvedProblems} solved
            </HeroChip>
            <HeroChip icon={ClipboardList}>
              {data.upcomingDeadlines.length} upcoming deadline
              {data.upcomingDeadlines.length === 1 ? "" : "s"}
            </HeroChip>
          </>
        }
        actions={
          <>
            <Button asChild size="sm" variant="hero" className="h-9 px-3.5">
              <Link href="/student/assignments">
                <ClipboardList aria-hidden="true" />
                Assignments
              </Link>
            </Button>
            <Button
              asChild
              size="sm"
              variant="hero-outline"
              className="h-9 px-3.5"
            >
              <Link href="/student/problems">
                <Code2 aria-hidden="true" />
                Problem bank
              </Link>
            </Button>
            <Button
              asChild
              size="sm"
              variant="hero-outline"
              className="h-9 px-3.5"
            >
              <Link href="/student/grades">
                <Award aria-hidden="true" />
                My grades
              </Link>
            </Button>
          </>
        }
      />

      <div className="mt-6 space-y-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Solved problems"
            value={data.stats.solvedProblems}
            hint={`${data.problems.total} accessible problems`}
            icon={CircleCheck}
            tone="success"
          />
          <StatCard
            label="Attempted problems"
            value={data.stats.attemptedProblems}
            hint={`${data.stats.solvedProblems} solved so far`}
            icon={Target}
            tone="info"
          />
          <StatCard
            label="Submissions"
            value={data.stats.totalSubmissions}
            hint={`${data.stats.acceptedSubmissions} accepted · ${data.stats.acceptanceRate}% acceptance`}
            icon={SquareTerminal}
            tone="primary"
          />
          <StatCard
            label="Current streak"
            value={`${data.stats.currentStreakDays}d`}
            hint="Consecutive days with an accepted submission"
            icon={Flame}
            tone="warning"
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div className="space-y-1.5">
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <CalendarClock className="size-4" aria-hidden="true" />
                  </span>
                  Upcoming deadlines
                </CardTitle>
                <CardDescription>
                  Published assignments for your lab and batch, ordered by
                  deadline.
                </CardDescription>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link href="/student/assignments">All assignments</Link>
              </Button>
            </CardHeader>
            <CardContent>
              {data.upcomingDeadlines.length === 0 ? (
                <EmptyState
                  icon={ClipboardList}
                  title="No upcoming deadlines"
                  description="When your teacher publishes an assignment targeted to your lab and batch, its deadline will appear here."
                />
              ) : (
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70 bg-background/50">
                  {data.upcomingDeadlines.map((assignment) => (
                    <div
                      key={assignment.id}
                      className="group flex flex-col gap-2 p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <Link
                          href={`/student/assignments/${assignment.id}`}
                          className="text-sm font-semibold text-foreground transition-colors group-hover:text-primary hover:underline"
                        >
                          {assignment.title}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {assignment.solvedCount}/{assignment.questionCount}{" "}
                          solved · {assignment.totalPoints} pts · Due{" "}
                          {formatDateTime(assignment.dueAt)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {assignment.isPastDue ? (
                          <Badge variant="warning">Past due</Badge>
                        ) : assignment.isOpen ? (
                          <Badge variant="success">Open</Badge>
                        ) : (
                          <Badge variant="info">Upcoming</Badge>
                        )}
                        {assignment.allowLateSubmission && (
                          <Badge variant="outline">Late allowed</Badge>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Target className="size-4" aria-hidden="true" />
                </span>
                Difficulty progress
              </CardTitle>
              <CardDescription>
                Solved and attempted problems across the accessible problem
                bank.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {data.difficultyProgress.map((entry) => {
                const percent =
                  entry.attempted > 0
                    ? Math.round((entry.solved / entry.attempted) * 100)
                    : 0;
                return (
                  <div key={entry.difficulty}>
                    <div className="flex items-center justify-between text-xs">
                      <StatusBadge status={entry.difficulty} />
                      <span className="text-muted-foreground tabular-nums">
                        {entry.solved} solved · {entry.attempted} attempted
                      </span>
                    </div>
                    <div
                      className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
                      role="progressbar"
                      aria-label={`${formatDifficulty(entry.difficulty)} solved progress`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={percent}
                    >
                      <div
                        className={cn(
                          "h-full rounded-full bg-linear-to-r transition-all",
                          DIFFICULTY_BARS[entry.difficulty] ??
                            "from-indigo-500 to-violet-500",
                        )}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Activity className="size-4" aria-hidden="true" />
              </span>
              Daily activity
            </CardTitle>
            <CardDescription>
              Graded submissions and accepted results per day over the last 14
              days (college timezone). Custom runs are excluded.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.dailyActivity.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No activity yet"
                description="Submit solutions to problems and your daily submission and acceptance progress will appear here."
              />
            ) : (
              (() => {
                const maxDaily = Math.max(
                  1,
                  ...data.dailyActivity.map((entry) => entry.submissions),
                );
                const totalDailySubmissions = data.dailyActivity.reduce(
                  (sum, entry) => sum + entry.submissions,
                  0,
                );
                const totalDailyAccepted = data.dailyActivity.reduce(
                  (sum, entry) => sum + entry.accepted,
                  0,
                );
                return (
                  <div className="space-y-4 rounded-xl border border-border/70 bg-background/50 p-4">
                    <div className="flex h-28 items-end gap-1.5">
                      {data.dailyActivity.map((entry) => {
                        const submissionHeight =
                          (entry.submissions / maxDaily) * 96;
                        const acceptedHeight =
                          (entry.accepted / maxDaily) * 96;
                        return (
                          <div
                            key={entry.date}
                            className="group flex h-full flex-1 flex-col items-center justify-end gap-1"
                            title={`${formatDateOnly(entry.date)}: ${entry.submissions} submission${
                              entry.submissions === 1 ? "" : "s"
                            }, ${entry.accepted} accepted`}
                          >
                            <div className="relative flex h-24 w-full items-end justify-center rounded-md bg-muted/40 transition-colors group-hover:bg-muted/70">
                              {entry.submissions > 0 && (
                                <div
                                  className="w-full rounded-md bg-linear-to-t from-primary to-violet-400 transition-all group-hover:brightness-110"
                                  style={{
                                    height: `${Math.max(3, submissionHeight)}px`,
                                  }}
                                />
                              )}
                              {entry.accepted > 0 && (
                                <div
                                  className="absolute bottom-0 left-1/2 w-1/2 -translate-x-1/2 rounded-md bg-linear-to-t from-emerald-600 to-emerald-400"
                                  style={{
                                    height: `${Math.max(3, acceptedHeight)}px`,
                                  }}
                                />
                              )}
                            </div>
                            <span className="text-[10px] text-muted-foreground tabular-nums">
                              {entry.date.slice(8)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="flex items-center gap-1.5">
                          <span className="size-2.5 rounded-sm bg-linear-to-t from-primary to-violet-400" />
                          Submissions ({totalDailySubmissions})
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span className="size-2.5 rounded-sm bg-linear-to-t from-emerald-600 to-emerald-400" />
                          Accepted ({totalDailyAccepted})
                        </span>
                      </div>
                      <span>
                        {formatDateOnly(data.dailyActivity[0]?.date)} –{" "}
                        {formatDateOnly(
                          data.dailyActivity[data.dailyActivity.length - 1]
                            ?.date,
                        )}
                      </span>
                    </div>
                  </div>
                );
              })()
            )}
          </CardContent>
        </Card>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div className="space-y-1.5">
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Code2 className="size-4" aria-hidden="true" />
                  </span>
                  Practice problems
                </CardTitle>
                <CardDescription>
                  Problems available from the public bank and your published
                  assignments.
                </CardDescription>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link href="/student/problems">Browse all</Link>
              </Button>
            </CardHeader>
            <CardContent>
              {data.problems.items.length === 0 ? (
                <EmptyState
                  icon={Code2}
                  title="No accessible problems yet"
                  description="Published public problems and problems attached to your published assignments will appear here."
                />
              ) : (
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70 bg-background/50">
                  {data.problems.items.map((problem) => (
                    <div
                      key={problem.id}
                      className="group flex flex-col gap-2 p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <Link
                          href={`/student/problems/${problem.slug}`}
                          className="text-sm font-semibold text-foreground transition-colors group-hover:text-primary hover:underline"
                        >
                          {problem.title}
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {formatDifficulty(problem.difficulty)} ·{" "}
                          {problem.hiddenTestCount} hidden test
                          {problem.hiddenTestCount === 1 ? "" : "s"}
                          {problem.assignment
                            ? ` · ${problem.assignment.title} (due ${formatDateTime(problem.assignment.dueAt)})`
                            : " · Practice"}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {problem.progress ? (
                          <StatusBadge status={problem.progress.status} />
                        ) : (
                          <Badge variant="muted">Not attempted</Badge>
                        )}
                        <StatusBadge status={problem.difficulty} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div className="space-y-1.5">
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Activity className="size-4" aria-hidden="true" />
                  </span>
                  Recent activity
                </CardTitle>
                <CardDescription>
                  Your latest runs and graded submissions.
                </CardDescription>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link href="/student/submissions">All submissions</Link>
              </Button>
            </CardHeader>
            <CardContent>
              {data.recentActivity.length === 0 ? (
                <EmptyState
                  icon={SquareTerminal}
                  title="No submissions yet"
                  description="Run or submit code in the workspace and your latest activity will appear here."
                />
              ) : (
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70 bg-background/50">
                  {data.recentActivity.map((submission) => (
                    <div
                      key={submission.id}
                      className="group flex flex-col gap-2 p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/student/submissions/${submission.id}`}
                            className="text-sm font-semibold text-foreground transition-colors group-hover:text-primary hover:underline"
                          >
                            {submission.problem.title}
                          </Link>
                          <Badge variant="outline">
                            {submission.isRunOnly ? "Run" : "Submit"}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {formatLanguage(submission.language)}
                          {submission.assignmentTitle
                            ? ` · ${submission.assignmentTitle}`
                            : ""}{" "}
                          · {formatDateTime(submission.submittedAt)}
                        </p>
                      </div>
                      <StatusBadge status={submission.status} />
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <GraduationCap className="size-4" aria-hidden="true" />
                </span>
                Academic profile
              </CardTitle>
              <CardDescription>
                Your current enrolment details from the college record.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DetailList
                items={[
                  { label: "Student ID", value: profile.studentId },
                  {
                    label: "Roll number",
                    value: profile.rollNumber || "Not provided",
                  },
                  {
                    label: "Department",
                    value: `${profile.department.name} (${profile.department.code})`,
                  },
                  {
                    label: "Current semester",
                    value: profile.currentSemester.label,
                  },
                  {
                    label: "Batch",
                    value: profile.batch
                      ? `${profile.batch.name} (${profile.batch.code})`
                      : "Not assigned",
                  },
                ]}
              />
              <Button asChild variant="outline" size="sm" className="mt-5">
                <Link href="/student/profile">
                  <UserRound className="size-4" />
                  View profile
                </Link>
              </Button>
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div className="space-y-1.5">
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <FlaskConical className="size-4" aria-hidden="true" />
                  </span>
                  Lab enrolment
                </CardTitle>
                <CardDescription>
                  Active labs and batches linked to your student record.
                </CardDescription>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link href="/student/labs">Lab details</Link>
              </Button>
            </CardHeader>
            <CardContent>
              {data.labs.length === 0 ? (
                <EmptyState
                  icon={FlaskConical}
                  title="No lab enrolment yet"
                  description="Lab enrolment is managed by the Super Admin. Once you are enrolled in a lab, your lab details and assignments will appear here."
                />
              ) : (
                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70 bg-background/50">
                  {data.labs.map((lab) => (
                    <div
                      key={`${lab.id}-${lab.batch.id}`}
                      className="flex flex-col gap-2 p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-sm font-semibold text-foreground">
                          {lab.name}{" "}
                          <span className="font-mono text-xs font-medium text-muted-foreground">
                            {lab.code}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {lab.batch.name} ({lab.batch.code}) ·{" "}
                          {lab.academicSession.name} · Room {lab.roomNumber}
                        </p>
                      </div>
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <ListChecks className="size-4" aria-hidden="true" />
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
