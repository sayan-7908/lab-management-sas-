import type { Metadata } from "next";
import Link from "next/link";
import { RefreshCw, Settings2, Trophy } from "lucide-react";
import { LeaderboardTable } from "@/components/analytics/leaderboard-table";
import { ConfirmActionButton } from "@/components/admin/confirm-action-button";
import {
  FilterBar,
  FilterField,
} from "@/components/admin/list-controls";
import { ExportFileButton } from "@/components/grading/export-file-button";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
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
import { adminLeaderboardQuerySchema } from "@/lib/validations/engagement";
import { requireRole } from "@/server/auth/session";
import {
  getAdminLeaderboard,
  getAdminLeaderboardOptions,
} from "@/server/services/leaderboards";

export const metadata: Metadata = {
  title: "Leaderboards",
};

export default async function AdminLeaderboardsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole("SUPER_ADMIN");
  const query = parseQueryParams(adminLeaderboardQuerySchema, await searchParams);
  const [options, board] = await Promise.all([
    getAdminLeaderboardOptions(),
    getAdminLeaderboard(query),
  ]);

  const reportParams = new URLSearchParams({
    type: "leaderboard",
    scope: query.scope,
    period: query.period,
  });
  if (query.scope !== "COLLEGE" && query.scopeId) {
    reportParams.set("scopeId", query.scopeId);
  }
  const csvHref = `/api/v1/admin/reports?${reportParams.toString()}&format=csv`;
  const pdfHref = `/api/v1/admin/reports?${reportParams.toString()}&format=pdf`;

  const rebuildBody = {
    scope: query.scope,
    ...(query.scope !== "COLLEGE" && query.scopeId
      ? { scopeId: query.scopeId }
      : {}),
    period: query.period,
  };

  return (
    <>
      <PageHeader
        title="Leaderboards"
        description="College, department, and lab rankings from PostgreSQL snapshots using the configurable coding, assignment, and consistency weights."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportFileButton href={csvHref} label="Leaderboard CSV" />
            <ExportFileButton href={pdfHref} label="Leaderboard PDF" />
            <Button asChild variant="outline" size="sm" className="h-9">
              <Link href="/admin/reports">
                <Trophy className="size-3.5" />
                Reports
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm" className="h-9">
              <Link href="/admin/settings#leaderboard-weights">
                <Settings2 className="size-3.5" />
                Weights
              </Link>
            </Button>
          </div>
        }
      />

      <FilterBar basePath="/admin/leaderboards">
        <FilterField label="Scope">
          <Select name="scope" defaultValue={query.scope}>
            <option value="COLLEGE">College-wide</option>
            <option value="DEPARTMENT">Department</option>
            <option value="LAB">Lab</option>
          </Select>
        </FilterField>
        <FilterField label="Department or lab" className="min-w-64 flex-[2]">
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

      <div className="mt-6 space-y-4">
        <Card>
          <CardHeader className="gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1.5">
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
                {formatDateTime(board.computedAt)} · {board.totalStudents}{" "}
                ranked student{board.totalStudents === 1 ? "" : "s"}
              </CardDescription>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <ConfirmActionButton
                endpoint="/api/v1/admin/leaderboards/rebuild"
                method="POST"
                body={rebuildBody}
                label={
                  <>
                    <RefreshCw className="size-3.5" />
                    Rebuild snapshot
                  </>
                }
                confirmLabel="Recalculate and store a fresh snapshot?"
                successMessage="Leaderboard snapshot rebuilt from live data."
                variant="outline"
              />
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 rounded-xl border bg-muted/20 p-4 text-xs sm:grid-cols-3 xl:grid-cols-5">
              <div>
                <p className="text-muted-foreground">Easy points</p>
                <p className="mt-1 font-semibold text-foreground tabular-nums">
                  {board.weights.easyPoints}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Medium points</p>
                <p className="mt-1 font-semibold text-foreground tabular-nums">
                  {board.weights.mediumPoints}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Hard points</p>
                <p className="mt-1 font-semibold text-foreground tabular-nums">
                  {board.weights.hardPoints}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Assignment score</p>
                <p className="mt-1 font-semibold text-foreground tabular-nums">
                  max {board.weights.assignmentMaxPoints} per assignment · cap{" "}
                  {board.weights.assignmentPointsCap}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Consistency</p>
                <p className="mt-1 font-semibold text-foreground tabular-nums">
                  streak {board.weights.streakPointsPerDay}/day (cap{" "}
                  {board.weights.streakCapDays}) · active{" "}
                  {board.weights.activeDayPoints}/day (cap{" "}
                  {board.weights.activeDaysCap})
                </p>
              </div>
            </div>

            {board.entries.length === 0 ? (
              <EmptyState
                icon={Trophy}
                title="No ranked students in this scope yet"
                description="Snapshots include every active student in scope; scores stay at zero until submissions or assignment grades exist."
              />
            ) : (
              <LeaderboardTable entries={board.entries} />
            )}
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground">
          Leaders are ranked by total points with tie-breakers (hard solved,
          medium solved, acceptance rate, earliest last accepted submission,
          student ID). Run-only executions are excluded.{" "}
          <Link
            href="/notifications"
            className="font-medium text-primary hover:underline"
          >
            Notifications
          </Link>{" "}
          and the worker keep snapshots fresh between rebuilds.
        </p>
      </div>
    </>
  );
}
