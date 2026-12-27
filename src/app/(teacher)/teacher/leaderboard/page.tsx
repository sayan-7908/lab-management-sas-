import type { Metadata } from "next";
import Link from "next/link";
import { ChartColumn, Trophy } from "lucide-react";
import { LeaderboardTable } from "@/components/analytics/leaderboard-table";
import {
  FilterBar,
  FilterField,
} from "@/components/admin/list-controls";
import { ExportFileButton } from "@/components/grading/export-file-button";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { NoActiveLabNotice } from "@/components/teaching/teacher-no-lab";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { teacherLeaderboardQuerySchema } from "@/lib/validations/engagement";
import { requireRole } from "@/server/auth/session";
import { getTeacherLeaderboard } from "@/server/services/leaderboards";
import { isNoActiveLabError } from "@/server/services/teaching/shared";

export const metadata: Metadata = {
  title: "Leaderboard",
};

export default async function TeacherLeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireRole("TEACHER");
  const query = parseQueryParams(
    teacherLeaderboardQuerySchema,
    await searchParams,
  );

  let board: Awaited<ReturnType<typeof getTeacherLeaderboard>>;
  try {
    board = await getTeacherLeaderboard(user.id, query);
  } catch (error) {
    if (isNoActiveLabError(error)) {
      return (
        <>
          <PageHeader
            title="Leaderboard"
            description="Lab and college leaderboards for your selected lab."
          />
          <NoActiveLabNotice />
        </>
      );
    }
    throw error;
  }

  return (
    <>
      <PageHeader
        title="Leaderboard"
        description={`Rankings for ${board.lab.name} (${board.lab.code}) and the wider college, computed from live submissions and assignment grades.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportFileButton
              href={`/api/v1/teacher/reports?type=leaderboard&format=csv&period=${query.period}`}
              label="Leaderboard CSV"
            />
            <ExportFileButton
              href={`/api/v1/teacher/reports?type=leaderboard&format=pdf&period=${query.period}`}
              label="Leaderboard PDF"
            />
            <Button asChild variant="outline" size="sm" className="h-9">
              <Link href="/teacher/analytics">
                <ChartColumn className="size-3.5" />
                Analytics
              </Link>
            </Button>
          </div>
        }
      />

      <FilterBar basePath="/teacher/leaderboard">
        <FilterField label="Scope">
          <Select name="scope" defaultValue={query.scope}>
            <option value="LAB">My lab ({board.lab.code})</option>
            <option value="COLLEGE">College-wide</option>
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

      <div className="mt-6 space-y-4">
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
              {board.timeZone} · Snapshot computed{" "}
              {formatDateTime(board.computedAt)} · {board.totalStudents} ranked
              student{board.totalStudents === 1 ? "" : "s"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {board.entries.length === 0 ? (
              <EmptyState
                icon={Trophy}
                title="No ranked students in this scope yet"
                description="Snapshots include enrolled students; scores stay at zero until submissions or graded assignments exist."
              />
            ) : (
              <LeaderboardTable entries={board.entries} />
            )}
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground">
          Scoring weights: easy {board.weights.easyPoints}, medium{" "}
          {board.weights.mediumPoints}, hard {board.weights.hardPoints}; each
          graded assignment contributes up to{" "}
          {board.weights.assignmentMaxPoints} points (capped at{" "}
          {board.weights.assignmentPointsCap} per period); consistency adds up
          to {board.weights.streakCapDays} streak points and{" "}
          {board.weights.activeDaysCap} active-day points. Run-only executions
          are excluded.
        </p>
      </div>
    </>
  );
}
