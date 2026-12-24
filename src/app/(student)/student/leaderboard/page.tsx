import type { Metadata } from "next";
import { Award, Medal, Trophy } from "lucide-react";
import { LeaderboardTable } from "@/components/analytics/leaderboard-table";
import {
  FilterBar,
  FilterField,
} from "@/components/admin/list-controls";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/format";
import {
  LEADERBOARD_PERIOD_LABELS,
  LEADERBOARD_SCOPE_LABELS,
} from "@/lib/leaderboard";
import { parseQueryParams } from "@/lib/query";
import { studentLeaderboardQuerySchema } from "@/lib/validations/engagement";
import { requireRole } from "@/server/auth/session";
import {
  getStudentLeaderboard,
  getStudentLeaderboardOptions,
} from "@/server/services/leaderboards";

export const metadata: Metadata = {
  title: "Leaderboard",
};

export default async function StudentLeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("STUDENT");
  const rawQuery = parseQueryParams(
    studentLeaderboardQuerySchema,
    await searchParams,
  );
  const query =
    rawQuery.scope === "LAB"
      ? rawQuery
      : { ...rawQuery, scopeId: undefined };
  const [options, board] = await Promise.all([
    getStudentLeaderboardOptions(user.id),
    getStudentLeaderboard(user.id, query),
  ]);

  return (
    <>
      <PageHeader
        title="Leaderboard"
        description="Your rank and the leaderboards you are allowed to view: college-wide, your department, and labs you are enrolled in."
      />

      <FilterBar basePath="/student/leaderboard">
        <FilterField label="Scope">
          <Select name="scope" defaultValue={query.scope}>
            <option value="COLLEGE">College-wide</option>
            <option value="DEPARTMENT">
              My department ({options.department.code})
            </option>
            <option value="LAB">An enrolled lab</option>
          </Select>
        </FilterField>
        <FilterField label="Enrolled lab (for lab scope)">
          <Select name="scopeId" defaultValue={query.scopeId ?? ""}>
            <option value="">Choose an enrolled lab</option>
            {options.labs.map((lab) => (
              <option key={lab.id} value={lab.id}>
                {lab.code} — {lab.name}
              </option>
            ))}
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
      <p className="mt-2 text-xs text-muted-foreground">
        Lab scope requires one of your enrolled labs. Department scope always
        shows {options.department.name}.
      </p>

      <div className="mt-6 space-y-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Medal className="size-4 text-primary" />
              Your standing
            </CardTitle>
            <CardDescription>
              {board.scopeName} ·{" "}
              {LEADERBOARD_PERIOD_LABELS[board.period]} · {board.periodKey} ·
              updated {formatDateTime(board.computedAt)}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {board.ownEntry ? (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
                <div className="rounded-xl border bg-muted/20 p-4">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Rank
                  </p>
                  <p className="mt-1 text-3xl font-semibold text-foreground tabular-nums">
                    #{board.ownEntry.rank}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    of {board.totalStudents} ranked student
                    {board.totalStudents === 1 ? "" : "s"}
                  </p>
                </div>
                <div className="rounded-xl border bg-muted/20 p-4">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Total points
                  </p>
                  <p className="mt-1 text-3xl font-semibold text-foreground tabular-nums">
                    {board.ownEntry.points}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Coding {board.ownEntry.codingPoints} · Assignment{" "}
                    {board.ownEntry.assignmentPoints}
                  </p>
                </div>
                <div className="rounded-xl border bg-muted/20 p-4">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Problem solving
                  </p>
                  <p className="mt-1 text-sm font-medium text-foreground tabular-nums">
                    Easy {board.ownEntry.easySolved} · Medium{" "}
                    {board.ownEntry.mediumSolved} · Hard{" "}
                    {board.ownEntry.hardSolved}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Unique accepted problems in this period
                  </p>
                </div>
                <div className="rounded-xl border bg-muted/20 p-4">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Consistency
                  </p>
                  <p className="mt-1 text-3xl font-semibold text-foreground tabular-nums">
                    {board.ownEntry.consistencyPoints}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Streak and active-day credit
                  </p>
                </div>
                <div className="rounded-xl border bg-muted/20 p-4">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    Acceptance rate
                  </p>
                  <p className="mt-1 text-3xl font-semibold text-foreground tabular-nums">
                    {board.ownEntry.acceptanceRate}%
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Graded submissions (run-only excluded)
                  </p>
                </div>
              </div>
            ) : (
              <EmptyState
                icon={Medal}
                title="You are not ranked in this snapshot yet"
                description="Your entry appears once you are part of the selected scope and the snapshot includes your student record."
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <Trophy className="size-4 text-primary" />
              {board.scopeName}
              <Badge variant="outline" className="font-mono">
                {board.scopeCode ?? "COLLEGE"}
              </Badge>
              <Badge variant="info">
                {LEADERBOARD_PERIOD_LABELS[board.period]}
              </Badge>
              <Badge variant="outline" className="font-mono">
                {board.periodKey}
              </Badge>
            </CardTitle>
            <CardDescription>
              {LEADERBOARD_SCOPE_LABELS[board.scope]} scope · Timezone{" "}
              {board.timeZone} · computed {formatDateTime(board.computedAt)}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {board.entries.length === 0 ? (
              <EmptyState
                icon={Award}
                title="No leaderboard entries yet"
                description="Check back after submissions or assignment grades are recorded for this scope."
              />
            ) : (
              <LeaderboardTable
                entries={board.entries}
                highlightStudentId={board.ownStudentId}
              />
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
